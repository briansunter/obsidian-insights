import { MarkdownView, type App } from 'obsidian';
import type { Insight, ReviseOps, RunMode, RunRequest, ThinkingStep } from '../types';
import { ALL_CATEGORIES } from '../types';
import type { InsightsSettings } from '../settings';
import { AgentClient } from '../agent/AgentClient';
import { preferredMarkdownView } from '../ui/markdownView';
import { reanchor, type ReanchorResult } from './reanchor';
import { diff } from '../util/textDiff';
import { InsightsStore } from './InsightsStore';
import {
	hunksCoveredByRanges,
	isRunForActiveNote,
	isFullRunOnCooldown,
	isValidCurrentNoteRange,
	isValidCurrentNoteFixRange,
} from './runnerPredicates';
import { decideRunMode } from './runnerMode';
import {
	pruneExpiredFullRuns,
	RunnerCommitter,
} from './runnerCommit';
import type { RunCtx, RunSnapshot } from './runnerTypes';
import {
	attachAnchors,
	editorTextForPath,
	resolveActiveNotePath,
} from './runnerViewState';

// Re-export the runner predicates so existing callers and tests that import
// them from InsightsRunner keep working. The helpers live in runnerPredicates.
export {
	hunksCoveredByRanges,
	isRunForActiveNote,
	isFullRunOnCooldown,
	isValidCurrentNoteRange,
	isValidCurrentNoteFixRange,
};

export interface RunnerDeps {
	app: App;
	store: InsightsStore;
	getSettings: () => InsightsSettings;
}

export class InsightsRunner {
	private deps: RunnerDeps;
	private agent = new AgentClient();
	private currentController: AbortController | null = null;
	private snapshotByPath = new Map<string, RunSnapshot>();
	// Per-note cooldown: a full run on note A records A's timestamp only and must
	// never block a first full run for note B. Pruned of expired entries on read
	// and write so the map cannot grow unboundedly across a session.
	private lastFullAtByPath = new Map<string, number>();
	private committer: RunnerCommitter;

	constructor(deps: RunnerDeps) {
		this.deps = deps;
		this.committer = new RunnerCommitter({
			app: deps.app,
			store: deps.store,
			snapshotByPath: this.snapshotByPath,
			lastFullAtByPath: this.lastFullAtByPath,
			ensureRunTextStillCurrent: (runCtx) => this.ensureRunTextStillCurrent(runCtx),
			ensureRunNoteStillActive: (runCtx) => this.ensureRunNoteStillActive(runCtx),
		});
	}

	async run(opts: { force?: boolean; reason?: string } = {}): Promise<void> {
		const { app, store, getSettings } = this.deps;
		const settings = getSettings();
		const force = !!opts.force;

		if (settings.paused && !force) return;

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
			store.startRun(file.path, settings.model, 'reanchor-only');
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
			store.finishRun('reanchor-only');
			return;
		}

		if (decision.mode === 'full' && !force) {
			const now = Date.now();
			this.pruneStaleFullAt(now, settings.cooldownAfterFullMs);
			const lastFullAt = this.lastFullAtByPath.get(file.path) ?? 0;
			if (isFullRunOnCooldown(lastFullAt, now, settings.cooldownAfterFullMs)) {
				console.debug('[insights] cooldown active, skipping auto-run', {
					notePath: file.path,
					elapsed: now - lastFullAt,
				});
				return;
			}
		}

		if (!settings.apiKey || settings.apiKey.trim().length === 0) {
			store.failRun('No API key set. Open plugin settings to configure.');
			return;
		}

		this.currentController?.abort();
		const controller = new AbortController();
		this.currentController = controller;

		const runCtx: RunCtx = {
			startedAt: Date.now(),
			notePath: file.path,
			textAtStart: text,
			signal: controller.signal,
			mode: decision.mode,
			committed: false,
			skippedReason: null,
		};

		store.startRun(file.path, settings.model, decision.mode);
		store.pushThinkingStep({
			kind: 'mode',
			mode: decision.mode,
			reason: decision.reason,
			at: Date.now(),
		});

		const request: RunRequest = {
			notePath: file.path,
			noteText: text,
			cursorLine: cursor.line,
			guidance,
			enabledCategories,
		};

		const callbacks = {
			onSearchBackendChange: (backend: 'qmd' | 'lexical') => store.setSearchBackend(backend),
			onThinkingStep: (step: ThinkingStep) => store.pushThinkingStep(step),
			onSubmitFull: (insights: Insight[]) => {
				if (runCtx.mode !== 'full') return;
				const enriched = this.attachAnchors(insights, text);
				runCtx.committed = this.commitFull(runCtx, enriched, settings);
			},
			onReviseOps: (ops: ReviseOps) => {
				if (runCtx.mode !== 'revise' || !reanchored) return;
				const enrichedAdds = this.attachAnchors(ops.add, text);
				runCtx.committed = this.commitRevise(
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
				if (!runCtx.committed) {
					if (runCtx.skippedReason) {
						store.abortRun();
					} else {
						store.failRun('The model finished without returning usable insights.');
					}
					return;
				}
				store.finishRun(runCtx.mode);
			},
		};

		// The controller is cleared in a finally so an unexpected agent rejection
		// cannot leave a stale currentController pinned on the runner (the next run
		// would then abort() a dead controller). Error propagation is unchanged:
		// finally adds no catch, so a rejection still surfaces from run(). The
		// guard clears only when this.currentController is still this run's
		// controller, so a newer run that superseded it during the await is never
		// cleared — exactly the same condition as the prior happy-path clear.
		try {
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
		} finally {
			if (this.currentController === controller) {
				this.currentController = null;
			}
		}
	}

	abort(): void {
		this.currentController?.abort();
		this.currentController = null;
	}

	/**
	 * Drops per-note full-run timestamps whose cooldown has already elapsed, so
	 * the map cannot grow unboundedly as the user moves between notes. Expired
	 * entries never block a run anyway (they are past their cooldown), so this is
	 * a memory bound only — it never changes a cooldown decision.
	 */
	private pruneStaleFullAt(now: number, cooldownMs: number): void {
		pruneExpiredFullRuns(this.lastFullAtByPath, now, cooldownMs);
	}

	/**
	 * The MarkdownView a run targets — the focused view, else the root-split
	 * most-recent leaf, else a Markdown leaf matching the active editor file.
	 * This is exactly the resolution the shared {@link preferredMarkdownView}
	 * helper owns, so citations, fixes, and runs all agree on which note
	 * "current note" means. Kept as a method because it is part of the runner's
	 * test-facing internal surface.
	 */
	private findTargetMarkdownView(): MarkdownView | null {
		return preferredMarkdownView(this.deps.app);
	}

	loadForActiveNote(): void {
		// The active leaf changed: any in-flight run belongs to a previous note
		// and must not be allowed to reach the store/sidebar. Cancel it before
		// loading state for the newly active note. The commit guards in
		// commitFull/commitRevise provide defense-in-depth if this abort races
		// an already-dispatched callback.
		this.abort();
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
		return decideRunMode(opts);
	}

	private attachAnchors(insights: Insight[], noteText: string): Insight[] {
		return attachAnchors(insights, noteText);
	}

	private commitFull(runCtx: RunCtx, insights: Insight[], settings: InsightsSettings): boolean {
		return this.committer.commitFull(runCtx, insights, settings);
	}

	private commitRevise(runCtx: RunCtx, ops: ReviseOps, settings: InsightsSettings, baseInsights: Insight[]): boolean {
		return this.committer.commitRevise(runCtx, ops, settings, baseInsights);
	}
	private ensureRunTextStillCurrent(runCtx: RunCtx): boolean {
		const current = this.editorTextForPath(runCtx.notePath);
		if (current === null || current === runCtx.textAtStart) return true;
		runCtx.skippedReason = 'Note changed while insights were generating; ignored stale results.';
		this.deps.store.pushThinkingStep({
			kind: 'text',
			text: runCtx.skippedReason,
			at: Date.now(),
		});
		return false;
	}

	/**
	 * The path of the current Markdown note, for the commit-guard equality check.
	 *
	 * Steps 1-2 (focused MarkdownView, then the root-split most-recent leaf) are
	 * the same resolution {@link preferredMarkdownView} owns, so this reuses it.
	 * The last resort is deliberately narrower than the helper's: the guard only
	 * needs the active editor file's PATH to compare, so it accepts that path
	 * even when no live MarkdownView displays it. `preferredMarkdownView`
	 * requires a matching leaf there because target-view resolution must read a
	 * real editor — a difference pinned by InsightsRunner.activeNote.test.ts.
	 */
	private activeNotePath(): string | null {
		return resolveActiveNotePath(this.deps.app);
	}

	private ensureRunNoteStillActive(runCtx: RunCtx): boolean {
		if (isRunForActiveNote(runCtx.notePath, this.activeNotePath())) return true;
		runCtx.skippedReason =
			'Active note changed while insights were generating; ignored stale results.';
		this.deps.store.pushThinkingStep({
			kind: 'text',
			text: runCtx.skippedReason,
			at: Date.now(),
		});
		return false;
	}

	private editorTextForPath(path: string): string | null {
		return editorTextForPath(this.deps.app, path);
	}
}
