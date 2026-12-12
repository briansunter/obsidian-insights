import { MarkdownView, type App } from 'obsidian';
import type { Insight, ReviseOps, RunRequest, ThinkingStep } from '../types';
import { ALL_CATEGORIES } from '../types';
import type { InsightsSettings } from '../settings';
import { AgentClient } from '../agent/AgentClient';
import { exceedsNoteCap } from '../agent/prompts';
import { diff } from '../util/textDiff';
import { preferredMarkdownView } from '../ui/markdownView';
import { reanchor, type ReanchorResult } from './reanchor';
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
	/** Overall time limit for one agent run, in ms. Defaults to RUN_TIMEOUT_MS. */
	runTimeoutMs?: number;
}

/** A stalled provider stream must not pin the sidebar in "generating" forever. */
export const RUN_TIMEOUT_MS = 3 * 60_000;
/** First pause for automatic runs after a failed automatic run; doubles per failure. */
export const AUTO_RETRY_BASE_MS = 60_000;
export const AUTO_RETRY_MAX_MS = 10 * 60_000;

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
	// The run currently talking to the provider, so an automatic trigger for the
	// same note can wait for it instead of aborting tokens already paid for.
	private inflight: { notePath: string; done: Promise<void>; waiting: boolean } | null = null;
	// Bumped by abort() (note switch, unload) so a trigger waiting on the
	// aborted run gives up instead of starting a new request afterwards.
	private abortEpoch = 0;
	// Automatic runs back off after failures (bad key, quota, rate limit) so each
	// pause in typing does not send another doomed request.
	private autoFailures = 0;
	private autoBlockedUntil = 0;

	constructor(deps: RunnerDeps) {
		this.deps = deps;
		this.committer = new RunnerCommitter({
			app: deps.app,
			store: deps.store,
			snapshotByPath: this.snapshotByPath,
			lastFullAtByPath: this.lastFullAtByPath,
			currentTextForRun: (runCtx) => this.editorTextForPath(runCtx.notePath),
			ensureRunNoteStillActive: (runCtx) => this.ensureRunNoteStillActive(runCtx),
		});
	}

	async run(opts: { force?: boolean; reason?: string } = {}): Promise<void> {
		const { app, store, getSettings } = this.deps;
		const settings = getSettings();
		const force = !!opts.force;

		if (!force && (settings.paused || (opts.reason === 'edit' && !settings.autoRun))) return;

		const view = this.findTargetMarkdownView();
		const file = view?.file;
		if (!view || !file) {
			if (force) {
				store.failRun('No markdown note open. Open a note in the main pane and try again.');
			}
			return;
		}

		const running = this.inflight;
		if (!force && running?.notePath === file.path) {
			// Let the in-flight run finish (its results are re-anchored onto the
			// newer text), then review what changed since. Only one trigger waits;
			// later ones are covered because it reads the editor when it resumes.
			if (running.waiting) return;
			running.waiting = true;
			const epoch = this.abortEpoch;
			await running.done;
			if (epoch !== this.abortEpoch) return;
			if (this.findTargetMarkdownView()?.file?.path !== file.path) return;
			return this.run(opts);
		}

		if (!force && Date.now() < this.autoBlockedUntil) {
			console.debug('[insights] automatic run backing off after a failure', {
				retryInMs: this.autoBlockedUntil - Date.now(),
			});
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

		const decision = decideRunMode({
			text,
			snapshot,
			reanchored,
			settings,
			force,
		});

		if (decision.mode === 'reanchor-only' && reanchored) {
			this.abort();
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
		let timedOut = false;
		const timeoutMs = this.deps.runTimeoutMs ?? RUN_TIMEOUT_MS;
		const timer = window.setTimeout(() => {
			if (controller.signal.aborted) return;
			timedOut = true;
			controller.abort();
		}, timeoutMs);
		let finishInflight!: () => void;
		const inflight = {
			notePath: file.path,
			done: new Promise<void>((resolve) => { finishInflight = resolve; }),
			waiting: false,
		};
		this.inflight = inflight;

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
		if (decision.mode === 'full') {
			const limits = { maxNoteChars: settings.maxNoteChars, fullFrontmatter: settings.sendFullFrontmatter };
			if (exceedsNoteCap(text, limits)) {
				// Recent edits are kept alongside the cursor section when the draft is cut.
				if (snapshot) request.focusLines = editedLines(snapshot.text, text);
				const what = request.focusLines?.length
					? 'the section around the cursor and your recent edits'
					: 'the section around the cursor';
				store.setNotice(
					`This note is longer than the ${settings.maxNoteChars.toLocaleString()}-character limit per run, so only ${what} was sent. Change the limit in Settings → Insights → Data sent per run.`,
				);
			}
		}

		const callbacks = {
			onSearchBackendChange: (backend: 'lexical') => { if (!controller.signal.aborted) store.setSearchBackend(backend); },
			onThinkingStep: (step: ThinkingStep) => { if (!controller.signal.aborted) store.pushThinkingStep(step); },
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
				this.failRun(err.message, force);
			},
			onDone: () => {
				if (runCtx.signal.aborted) return;
				if (!runCtx.committed) {
					if (runCtx.skippedReason) {
						store.abortRun();
					} else {
						this.failRun('The model finished without returning usable insights.', force);
					}
					return;
				}
				this.resetAutoRetry();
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
					automatic: !force,
					app,
					settings,
					request,
					signal: controller.signal,
					callbacks,
				});
			} else if (decision.mode === 'revise' && reanchored) {
				await this.agent.run({
					mode: 'revise',
					automatic: !force,
					previousText: snapshot?.text,
					app,
					settings,
					request,
					existing: reanchored.insights,
					hunks: decision.hunks,
					staleIds: reanchored.staleIds,
					driftedIds: reanchored.driftedIds,
					signal: controller.signal,
					callbacks,
				});
			}
		} finally {
			window.clearTimeout(timer);
			const stillCurrent = this.currentController === controller;
			if (stillCurrent) {
				this.currentController = null;
			}
			if (this.inflight === inflight) this.inflight = null;
			if (timedOut && stillCurrent && store.getState().notePath === file.path) {
				// The agent returns silently on abort, so settle the status here.
				if (runCtx.committed) {
					this.resetAutoRetry();
					store.finishRun(runCtx.mode);
				} else {
					this.failRun(`The provider did not finish within ${Math.round(timeoutMs / 1000)} seconds.`, force);
				}
			}
			finishInflight();
		}
	}

	/** Clears the automatic-run backoff, e.g. after the user changes settings. */
	resetAutoRetry(): void {
		this.autoFailures = 0;
		this.autoBlockedUntil = 0;
	}

	private failRun(message: string, manual: boolean): void {
		if (manual) {
			this.deps.store.failRun(message);
			return;
		}
		const delay = Math.min(AUTO_RETRY_BASE_MS * 2 ** this.autoFailures, AUTO_RETRY_MAX_MS);
		this.autoFailures++;
		this.autoBlockedUntil = Date.now() + delay;
		this.deps.store.failRun(
			`${message} Automatic reviews pause for ${Math.round(delay / 60_000)} min; use Regenerate to retry now.`,
		);
	}

	abort(): void {
		this.abortEpoch++;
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
		const { store, getSettings } = this.deps;
		const settings = getSettings();
		const view = this.findTargetMarkdownView();
		const file = view?.file;
		// Returning focus from the sidebar to its editor is still the same run.
		if (this.currentController && file && store.getState().notePath === file.path) return;
		this.abort();
		store.clearForNote(file?.path ?? null);
		if (!view || !file) return;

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
		// Merely viewing the note must not advance the diff baseline for its next run.
		store.replaceInsights(reanchored.insights, file.path, settings.model, 'reanchor-only');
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

/** 0-based lines changed since the last run, a few per edit, at most 40. */
function editedLines(previous: string, next: string): number[] {
	const out: number[] = [];
	for (const h of diff(previous, next)) {
		const first = Math.max(0, h.newFrom - 1);
		const last = Math.max(first, Math.min(h.newTo - 1, first + 4));
		for (let i = first; i <= last && out.length < 40; i++) out.push(i);
	}
	return out;
}
