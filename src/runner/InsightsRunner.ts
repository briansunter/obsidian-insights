import { MarkdownView, TFile, type App } from 'obsidian';
import type { Insight, ReviseOps, RunMode, RunRequest, ThinkingStep } from '../types';
import { ALL_CATEGORIES } from '../types';
import type { InsightsSettings } from '../settings';
import { AgentClient } from '../agent/AgentClient';
import { reanchor, type ReanchorResult } from './reanchor';
import { diff, estimateTokens, formatHunksForPrompt } from '../util/textDiff';
import { driftScore } from '../util/levenshtein';
import { InsightsStore } from './InsightsStore';

export interface RunnerDeps {
	app: App;
	store: InsightsStore;
	getSettings: () => InsightsSettings;
}

interface RunSnapshot {
	text: string;
	insights: Insight[];
	lastRunAt: number;
	lastMode: RunMode;
}

interface RunCtx {
	startedAt: number;
	notePath: string;
	textAtStart: string;
	snapshotAtStart: RunSnapshot | null;
	signal: AbortSignal;
	mode: RunMode;
}

export class InsightsRunner {
	private deps: RunnerDeps;
	private agent = new AgentClient();
	private currentController: AbortController | null = null;
	private snapshotByPath = new Map<string, RunSnapshot>();
	private lastFullAt = 0;

	constructor(deps: RunnerDeps) {
		this.deps = deps;
	}

	async run(opts: { force?: boolean; reason?: string } = {}): Promise<void> {
		const { app, store, getSettings } = this.deps;
		const settings = getSettings();
		const force = !!opts.force;

		const view = this.findTargetMarkdownView();
		const file = view?.file;
		if (!view || !file) {
			if (force) {
				store.failRun('No markdown note open. Open a note in the main pane and try again.');
			}
			return;
		}

		store.clearForNote(file.path);

		const text = view.editor.getValue();
		if (!force && text.length < settings.minNoteChars) return;

		const enabledCategories = ALL_CATEGORIES.filter(
			(c) => settings.enabledCategories[c] !== false,
		);
		if (enabledCategories.length === 0) {
			if (force) {
				store.failRun('No insight categories enabled. Open settings and enable at least one.');
			}
			return;
		}

		const cursor = view.editor.getCursor();
		const guidance = settings.defaultGuidance ?? '';
		const snapshot = this.snapshotByPath.get(file.path) ?? null;

		const reanchored: ReanchorResult | null = snapshot
			? reanchor(snapshot.insights, text, { driftThreshold: settings.driftThreshold })
			: null;

		const decision = this.decideMode({
			text,
			snapshot,
			reanchored,
			settings,
			force,
		});

		if (decision.mode === 'reanchor-only' && reanchored) {
			store.pushThinkingStep({
				kind: 'mode',
				mode: decision.mode,
				reason: decision.reason,
				at: Date.now(),
			});
			this.snapshotByPath.set(file.path, {
				text,
				insights: reanchored.insights,
				lastRunAt: Date.now(),
				lastMode: 'reanchor-only',
			});
			store.replaceInsights(reanchored.insights, file.path, settings.model, 'reanchor-only');
			return;
		}

		if (decision.mode === 'full' && this.lastFullAt > 0 && !force) {
			const elapsed = Date.now() - this.lastFullAt;
			if (elapsed < settings.cooldownAfterFullMs) {
				console.debug('[insights] cooldown active, skipping auto-run', { elapsed });
				return;
			}
		}

		if (!settings.apiKey || settings.apiKey.trim().length === 0) {
			store.failRun('No API key set. Open plugin settings to configure.');
			return;
		}

		store.pushThinkingStep({
			kind: 'mode',
			mode: decision.mode,
			reason: decision.reason,
			at: Date.now(),
		});

		this.currentController?.abort();
		const controller = new AbortController();
		this.currentController = controller;

		const runCtx: RunCtx = {
			startedAt: Date.now(),
			notePath: file.path,
			textAtStart: text,
			snapshotAtStart: snapshot ? structuredClone(snapshot) : null,
			signal: controller.signal,
			mode: decision.mode,
		};

		store.startRun(file.path, settings.model, decision.mode);

		const request: RunRequest = {
			notePath: file.path,
			noteText: text,
			cursorLine: cursor.line,
			guidance,
			enabledCategories,
		};

		const callbacks = {
			onSearchBackendChange: (backend: 'qmd' | 'lexical') => store.setSearchBackend(backend),
			onPartialInsights: () => {
				/* not used here; revise/full apply on commit */
			},
			onThinkingStep: (step: ThinkingStep) => store.pushThinkingStep(step),
			onSubmitFull: (insights: Insight[]) => {
				if (runCtx.mode !== 'full') return;
				const enriched = this.attachAnchors(insights, text);
				this.commitFull(runCtx, enriched, settings);
			},
			onReviseOps: (ops: ReviseOps) => {
				if (runCtx.mode !== 'revise' || !reanchored) return;
				const enrichedAdds = this.attachAnchors(ops.add, text);
				this.commitRevise(
					runCtx,
					{ ...ops, add: enrichedAdds },
					settings,
					reanchored.insights,
				);
			},
			onError: (err: Error) => {
				if (runCtx.signal.aborted) return;
				store.failRun(err.message);
			},
			onDone: () => {
				if (runCtx.signal.aborted) return;
				const finalInsights = this.snapshotByPath.get(runCtx.notePath)?.insights ?? [];
				store.finishRun(finalInsights, runCtx.mode);
			},
		};

		if (decision.mode === 'full') {
			await this.agent.run({
				mode: 'full',
				app,
				settings,
				request,
				signal: controller.signal,
				callbacks,
			});
		} else if (decision.mode === 'revise' && reanchored) {
			const hunks = diff(snapshot?.text ?? '', text);
			await this.agent.run({
				mode: 'revise',
				app,
				settings,
				request,
				existing: reanchored.insights,
				hunks,
				staleIds: reanchored.staleIds,
				driftedIds: reanchored.driftedIds,
				signal: controller.signal,
				callbacks,
			});
		}

		if (this.currentController === controller) {
			this.currentController = null;
		}
	}

	abort(): void {
		this.currentController?.abort();
		this.currentController = null;
	}

	private findTargetMarkdownView(): MarkdownView | null {
		const active = this.deps.app.workspace.getActiveViewOfType(MarkdownView);
		if (active && active.file) return active;
		let fallback: MarkdownView | null = null;
		this.deps.app.workspace.iterateAllLeaves((leaf) => {
			if (fallback) return;
			if (leaf.view instanceof MarkdownView && leaf.view.file) {
				fallback = leaf.view;
			}
		});
		return fallback;
	}

	loadForActiveNote(): void {
		const { app, store, getSettings } = this.deps;
		const settings = getSettings();
		const view = app.workspace.getActiveViewOfType(MarkdownView);
		const file = view?.file;
		if (!view || !file) return;
		store.clearForNote(file.path);

		const snapshot = this.snapshotByPath.get(file.path);
		if (!snapshot) return;

		const text = view.editor.getValue();
		if (text === snapshot.text) {
			store.replaceInsights(snapshot.insights, file.path, settings.model, snapshot.lastMode);
			return;
		}

		const reanchored = reanchor(snapshot.insights, text, {
			driftThreshold: settings.driftThreshold,
		});
		this.snapshotByPath.set(file.path, {
			text,
			insights: reanchored.insights,
			lastRunAt: Date.now(),
			lastMode: 'reanchor-only',
		});
		store.replaceInsights(reanchored.insights, file.path, settings.model, 'reanchor-only');
	}

	resetSearchBackend(): void {
		this.agent.resetSearchBackend();
	}

	private decideMode(opts: {
		text: string;
		snapshot: RunSnapshot | null;
		reanchored: ReanchorResult | null;
		settings: InsightsSettings;
		force: boolean;
	}): { mode: RunMode; reason: string } {
		const { text, snapshot, reanchored, settings, force } = opts;

		if (force) return { mode: 'full', reason: 'manual regenerate' };
		if (!snapshot || !reanchored) return { mode: 'full', reason: 'first run for this note' };
		if (!settings.incrementalEnabled) return { mode: 'full', reason: 'incremental disabled in settings' };

		const totalCurrent = reanchored.insights.filter((i) => i.source.kind === 'current-note').length;
		const staleFraction = totalCurrent > 0 ? reanchored.staleIds.size / totalCurrent : 0;

		if (staleFraction > settings.staleFractionThreshold) {
			return { mode: 'full', reason: `stale fraction ${staleFraction.toFixed(2)} exceeds threshold` };
		}

		const hunks = diff(snapshot.text, text);
		if (hunks.length === 0 && reanchored.driftedIds.size === 0 && reanchored.staleIds.size === 0) {
			return { mode: 'reanchor-only', reason: 'no changes since last run' };
		}

		const coveredRanges = reanchored.insights
			.filter((i) => !i.stale && i.source.kind === 'current-note')
			.map((i) => ({ from: i.source.from, to: (i.source as { from: number; to: number }).to }));
		const allCovered = hunks.every((h) =>
			coveredRanges.some((r) => h.newFrom >= r.from && h.newTo <= r.to),
		);

		if (allCovered && reanchored.staleIds.size === 0 && reanchored.driftedIds.size === 0) {
			return { mode: 'reanchor-only', reason: 'all changes within existing anchors' };
		}

		const nextLines = text.split('\n');
		const formatted = formatHunksForPrompt(hunks, nextLines, {
			contextLines: 3,
			maxChars: settings.maxDiffTokens * 4,
		});
		const diffTokens = estimateTokens(formatted.text);
		if (diffTokens > settings.maxDiffTokens) {
			return { mode: 'full', reason: `diff too large (~${diffTokens} tokens > ${settings.maxDiffTokens})` };
		}

		return { mode: 'revise', reason: `${reanchored.staleIds.size} stale, ${reanchored.driftedIds.size} drifted, ${hunks.length} hunks` };
	}

	private attachAnchors(insights: Insight[], noteText: string): Insight[] {
		const lines = noteText.split('\n');
		const now = Date.now();
		return insights.map((i) => {
			const baseId = i.id && i.id.length > 0 ? i.id : crypto.randomUUID();
			let anchor = '';
			if (i.source.kind === 'current-note') {
				const from = clamp(i.source.from, 1, lines.length);
				const to = clamp(i.source.to, from, lines.length);
				anchor = lines.slice(from - 1, to).join('\n');
			} else {
				anchor = i.currentAnchorText ?? '';
			}
			return {
				...i,
				id: baseId,
				originalAnchorText: i.originalAnchorText && i.originalAnchorText.length > 0 ? i.originalAnchorText : anchor,
				currentAnchorText: anchor,
				anchorDriftScore: 0,
				stale: false,
				createdAt: i.createdAt > 0 ? i.createdAt : now,
				lastTouchedAt: now,
				isNew: i.isNew ?? true,
			};
		});
	}

	private commitFull(runCtx: RunCtx, insights: Insight[], settings: InsightsSettings): void {
		if (runCtx.signal.aborted) return;
		const capped = capByConfidence(insights, settings.maxInsights);
		this.snapshotByPath.set(runCtx.notePath, {
			text: runCtx.textAtStart,
			insights: capped,
			lastRunAt: Date.now(),
			lastMode: 'full',
		});
		this.lastFullAt = Date.now();
		this.deps.store.replaceInsights(capped, runCtx.notePath, settings.model, 'full');
	}

	private commitRevise(
		runCtx: RunCtx,
		ops: ReviseOps,
		settings: InsightsSettings,
		baseInsights: Insight[],
	): void {
		if (runCtx.signal.aborted) return;

		const lines = runCtx.textAtStart.split('\n');
		const lineCount = lines.length;
		const knownIds = new Set(baseInsights.map((i) => i.id));
		const isValidVaultPath = (path: string): boolean => {
			const f = this.deps.app.vault.getAbstractFileByPath(path);
			return f instanceof TFile;
		};

		let rejected = 0;

		const dropSet = new Set<string>();
		for (const id of ops.drop) {
			if (knownIds.has(id)) dropSet.add(id);
			else rejected++;
		}

		const updateMap = new Map<
			string,
			{ title?: string; body?: string; source?: Insight['source']; confidence?: number }
		>();
		for (const u of ops.update) {
			if (!knownIds.has(u.id)) {
				rejected++;
				continue;
			}
			if (u.source) {
				if (u.source.kind === 'current-note') {
					if (u.source.from < 1 || u.source.to < u.source.from || u.source.to > lineCount) {
						rejected++;
						continue;
					}
				} else if (u.source.kind === 'vault-note' && !isValidVaultPath(u.source.path)) {
					rejected++;
					continue;
				}
			}
			updateMap.set(u.id, u);
		}

		const adds: Insight[] = [];
		const seenAddKeys = new Set<string>();
		for (const a of ops.add) {
			if (a.source.kind === 'current-note') {
				if (a.source.from < 1 || a.source.to < a.source.from || a.source.to > lineCount) {
					rejected++;
					continue;
				}
			} else if (!isValidVaultPath(a.source.path)) {
				rejected++;
				continue;
			}
			const key = `${a.category}|${(a.currentAnchorText ?? '').slice(0, 200)}|${a.title}`;
			if (seenAddKeys.has(key)) {
				rejected++;
				continue;
			}
			seenAddKeys.add(key);
			adds.push(a);
		}

		const next: Insight[] = [];
		const now = Date.now();
		for (const ins of baseInsights) {
			if (dropSet.has(ins.id)) continue;
			const u = updateMap.get(ins.id);
			if (!u) {
				next.push(ins);
				continue;
			}
			const updated: Insight = {
				...ins,
				title: u.title ?? ins.title,
				body: u.body ?? ins.body,
				source: u.source ?? ins.source,
				confidence: u.confidence ?? ins.confidence,
				lastTouchedAt: now,
				isUpdated: true,
			};
			if (u.source && u.source.kind === 'current-note') {
				const slice = lines.slice(u.source.from - 1, u.source.to).join('\n');
				updated.currentAnchorText = slice;
				updated.anchorDriftScore = driftScore(updated.originalAnchorText, slice);
			}
			next.push(updated);
		}
		for (const a of adds) next.push(a);

		const dedupedAndCapped = capByConfidence(dedupeByAnchor(next), settings.maxInsights);

		this.snapshotByPath.set(runCtx.notePath, {
			text: runCtx.textAtStart,
			insights: dedupedAndCapped,
			lastRunAt: Date.now(),
			lastMode: 'revise',
		});
		this.deps.store.replaceInsights(dedupedAndCapped, runCtx.notePath, settings.model, 'revise');

		this.deps.store.pushThinkingStep({
			kind: 'ops',
			drop: dropSet.size,
			update: updateMap.size,
			add: adds.length,
			rejected,
			at: Date.now(),
		});
		console.debug('[insights] applied ops', {
			drop: dropSet.size,
			update: updateMap.size,
			add: adds.length,
			rejected,
		});
	}
}

function clamp(n: number, min: number, max: number): number {
	if (n < min) return min;
	if (n > max) return max;
	return n;
}

function dedupeByAnchor(list: Insight[]): Insight[] {
	const seen = new Map<string, Insight>();
	for (const ins of list) {
		const key = `${ins.category}|${(ins.currentAnchorText ?? '').slice(0, 200)}`;
		const existing = seen.get(key);
		if (!existing || ins.confidence > existing.confidence) {
			seen.set(key, ins);
		}
	}
	return [...seen.values()];
}

function capByConfidence(list: Insight[], cap: number): Insight[] {
	if (list.length <= cap) return list;
	const sorted = [...list].sort((a, b) => b.confidence - a.confidence);
	return sorted.slice(0, cap);
}
