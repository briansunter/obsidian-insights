import { TFile, type App } from 'obsidian';
import type { Insight, ReviseOps } from '../types';
import type { InsightsSettings } from '../settings';
import { InsightsStore } from './InsightsStore';
import {
	isValidCurrentNoteFixRange,
	isValidCurrentNoteRange,
} from './runnerPredicates';
import type { RunCtx, RunSnapshot } from './runnerTypes';
import { reanchor } from './reanchor';
import { exceedsNoteCap } from '../agent/prompts';
import { longLineLimit } from '../agent/contextLimits';

export interface RunnerCommitterDeps {
	app: App;
	store: InsightsStore;
	snapshotByPath: Map<string, RunSnapshot>;
	lastFullAtByPath: Map<string, number>;
	/** The run note's live editor text, or null when no editor shows it. */
	currentTextForRun: (runCtx: RunCtx) => string | null;
	ensureRunNoteStillActive: (runCtx: RunCtx) => boolean;
}

export function pruneExpiredFullRuns(
	lastFullAtByPath: Map<string, number>,
	now: number,
	cooldownMs: number,
): void {
	if (cooldownMs <= 0) {
		lastFullAtByPath.clear();
		return;
	}
	for (const [path, at] of lastFullAtByPath) {
		if (now - at >= cooldownMs) lastFullAtByPath.delete(path);
	}
}

export class RunnerCommitter {
	private deps: RunnerCommitterDeps;

	constructor(deps: RunnerCommitterDeps) {
		this.deps = deps;
	}

	commitFull(runCtx: RunCtx, insights: Insight[], settings: InsightsSettings): boolean {
		if (!this.canCommit(runCtx)) return false;

		// the citation-provenance rule backstop: a provenance-accepted vault-note path must still point
		// at a file that exists at commit time. An outgoing-link target may be
		// unresolved, or the note may have been deleted mid-run.
		const existing = this.filterExistingVaultSources(insights);
		const lines = runCtx.textAtStart.split('\n');
		const lineCount = lines.length;
		const bounded = this.filterValidCurrentNoteRanges(existing, lineCount);
		const fixedSanitized = this.sanitizeCurrentNoteFixes(bounded, lines, settings);
		const capped = capByConfidence(fixedSanitized, settings.maxInsights);

		this.deps.snapshotByPath.set(runCtx.notePath, {
			text: runCtx.textAtStart,
			insights: capped,
			lastRunAt: Date.now(),
			lastMode: 'full',
		});
		const now = Date.now();
		pruneExpiredFullRuns(this.deps.lastFullAtByPath, now, settings.cooldownAfterFullMs);
		this.deps.lastFullAtByPath.set(runCtx.notePath, now);
		this.deps.store.replaceInsights(this.forCurrentText(runCtx, capped, settings), runCtx.notePath, settings.model, 'full');
		return true;
	}

	commitRevise(
		runCtx: RunCtx,
		ops: ReviseOps,
		settings: InsightsSettings,
		baseInsights: Insight[],
	): boolean {
		if (!this.canCommit(runCtx)) return false;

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
			{
				title?: string;
				body?: string;
				source?: Insight['source'];
				confidence?: number;
				fix?: Insight['fix'] | null;
			}
		>();
		for (const u of ops.update) {
			if (!knownIds.has(u.id)) {
				rejected++;
				continue;
			}
			if (u.source) {
				if (u.source.kind === 'current-note') {
					if (!isValidCurrentNoteRange(u.source, lineCount)) {
						rejected++;
						continue;
					}
				} else if (!isValidVaultPath(u.source.path)) {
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
				if (!isValidCurrentNoteRange(a.source, lineCount)) {
					rejected++;
					continue;
				}
			} else if (!isValidVaultPath(a.source.path)) {
				rejected++;
				continue;
			}
			const key = JSON.stringify([anchorKey(a), a.title]);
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
			const sourceChanged = u.source && anchorKey({ ...ins, source: u.source }) !== anchorKey(ins);
			const updated: Insight = {
				...ins,
				title: u.title ?? ins.title,
				body: u.body ?? ins.body,
				source: u.source ?? ins.source,
				confidence: u.confidence ?? ins.confidence,
				fix: u.fix === undefined && !sourceChanged ? ins.fix : u.fix ?? undefined,
				fixAnchorText: undefined,
				lastTouchedAt: now,
				isUpdated: true,
			};
			if (u.source && u.source.kind === 'current-note') {
				const slice = lines.slice(u.source.from - 1, u.source.to).join('\n');
				updated.originalAnchorText = slice;
				updated.currentAnchorText = slice;
				updated.stale = false;
				updated.anchorDriftScore = 0;
			} else if (sourceChanged) {
				updated.originalAnchorText = '';
				updated.currentAnchorText = '';
				updated.anchorDriftScore = 0;
				updated.stale = false;
			}
			next.push(updated);
		}
		for (const a of adds) next.push(a);

		const fixSanitized = this.sanitizeCurrentNoteFixes(next, lines, settings);
		const dedupedAndCapped = capByConfidence(dedupeByAnchor(fixSanitized), settings.maxInsights);

		this.deps.snapshotByPath.set(runCtx.notePath, {
			text: runCtx.textAtStart,
			insights: dedupedAndCapped,
			lastRunAt: Date.now(),
			lastMode: 'revise',
		});
		this.deps.store.replaceInsights(this.forCurrentText(runCtx, dedupedAndCapped, settings), runCtx.notePath, settings.model, 'revise');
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
		return true;
	}

	private canCommit(runCtx: RunCtx): boolean {
		return !runCtx.signal.aborted && this.deps.ensureRunNoteStillActive(runCtx);
	}

	/**
	 * The insights to display for the run's note. The snapshot always keeps the
	 * text the run was generated against, so the next run diffs from it. When
	 * the user kept typing during the run, the displayed insights are re-anchored
	 * onto the live text instead of being thrown away: anchors that no longer
	 * exist are marked stale (and lose their fix), and fixes only move with an
	 * exact anchor match. Applying a fix still verifies its anchor text.
	 */
	private forCurrentText(runCtx: RunCtx, insights: Insight[], settings: InsightsSettings): Insight[] {
		const current = this.deps.currentTextForRun(runCtx);
		if (current === null || current === runCtx.textAtStart) return insights;
		this.deps.store.pushThinkingStep({
			kind: 'text',
			text: 'Note changed while insights were generating; re-anchored results to the current text.',
			at: Date.now(),
		});
		return reanchor(insights, current, { driftThreshold: settings.driftThreshold }).insights;
	}

	private filterExistingVaultSources(insights: Insight[]): Insight[] {
		const out: Insight[] = [];
		for (const ins of insights) {
			if (ins.source.kind === 'vault-note') {
				const file = this.deps.app.vault.getAbstractFileByPath(ins.source.path);
				if (!(file instanceof TFile)) {
					console.warn(
						'[insights] dropped vault-note insight at commit: path is not an existing file',
						ins.source.path,
					);
					continue;
				}
			}
			out.push(ins);
		}
		return out;
	}

	private filterValidCurrentNoteRanges(insights: Insight[], lineCount: number): Insight[] {
		const out: Insight[] = [];
		for (const ins of insights) {
			if (ins.source.kind === 'current-note' && !isValidCurrentNoteRange(ins.source, lineCount)) {
				console.warn(
					'[insights] dropped current-note insight at full commit: source range out of bounds',
					{ from: ins.source.from, to: ins.source.to, lineCount },
				);
				continue;
			}
			out.push(ins);
		}
		return out;
	}

	private sanitizeCurrentNoteFixes(insights: Insight[], lines: string[], settings: InsightsSettings): Insight[] {
		const lineCount = lines.length;
		// When the draft was over the per-run cap, lines longer than this were
		// shown to the model cut short. A fix on them would overwrite text the
		// model never saw, so such fixes are dropped.
		const capped = exceedsNoteCap(lines.join('\n'), {
			maxNoteChars: settings.maxNoteChars,
			fullFrontmatter: settings.sendFullFrontmatter,
		});
		const cutAt = longLineLimit(settings.maxNoteChars);
		return insights.map((ins) => {
			if (!ins.fix) return ins;
			// A vault-note fix names lines of another note that the run never
			// snapshotted, so there is no anchor text to verify before editing it.
			// Applying it would replace those lines by number alone. Drop it; the
			// card offers Auto-fix, which re-reads the note and applies strictly.
			if (ins.source.kind !== 'current-note') return { ...ins, fix: undefined, fixAnchorText: undefined };
			if (capped && lines.slice(ins.fix.from - 1, ins.fix.to).some((line) => line.length > cutAt)) {
				return { ...ins, fix: undefined, fixAnchorText: undefined };
			}
			if (isValidCurrentNoteFixRange(ins.fix, lineCount)) {
				return { ...ins, fixAnchorText: lines.slice(ins.fix.from - 1, ins.fix.to).join('\n') };
			}
			console.warn('[insights] stripped out-of-bounds fix from current-note insight', {
				from: ins.fix.from,
				to: ins.fix.to,
				lineCount,
			});
			return { ...ins, fix: undefined, fixAnchorText: undefined };
		});
	}
}

function anchorKey(insight: Insight): string {
	const { source } = insight;
	return JSON.stringify([insight.category, source.kind, source.kind === 'vault-note' ? source.path : null, source.from, source.to]);
}

function dedupeByAnchor(list: Insight[]): Insight[] {
	const seen = new Map<string, Insight>();
	for (const ins of list) {
		const key = anchorKey(ins);
		const existing = seen.get(key);
		if (!existing || ins.confidence > existing.confidence) seen.set(key, ins);
	}
	return [...seen.values()];
}

function capByConfidence(list: Insight[], cap: number): Insight[] {
	if (list.length <= cap) return list;
	const sorted = [...list].sort((a, b) => b.confidence - a.confidence);
	return sorted.slice(0, cap);
}
