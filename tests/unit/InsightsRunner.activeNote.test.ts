import { describe, it, expect } from 'vitest';
import { App, MarkdownView, TFile, WorkspaceLeaf } from 'obsidian';
import { InsightsRunner } from '../../src/runner/InsightsRunner';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS } from '../../src/settings';

/**
 * Regression coverage for the active-note run-switch race (lifecycle half).
 *
 * On `active-leaf-change` the plugin calls `runner.loadForActiveNote()` for the
 * newly active note. Any in-flight run still belongs to the previous note, so it
 * must be cancelled before state for the new note is loaded — otherwise the
 * stale run can finish later and replace the sidebar. `this.abort()` runs first,
 * unconditionally, so the cancellation does not depend on resolving an active
 * view.
 */
describe('InsightsRunner active-note switch', () => {
	it('cancels an in-flight run when the active note is loaded after a leaf change', () => {
		const app = new App();
		const store = new InsightsStore();
		const runner = new InsightsRunner({
			app,
			store,
			getSettings: () => DEFAULT_SETTINGS,
		});

		// Simulate a run that is still in flight for the previously active note.
		const inFlight = new AbortController();
		const internals = runner as unknown as { currentController: AbortController | null };
		internals.currentController = inFlight;
		expect(inFlight.signal.aborted).toBe(false);

		runner.loadForActiveNote();

		// The previous run is cancelled and the controller slot is cleared.
		expect(inFlight.signal.aborted).toBe(true);
		expect(internals.currentController).toBeNull();
	});
});

/**
 * Active-note resolution for the commit guard.
 *
 * The guard must keep blocking a run whose note is no longer active (the race
 * fix), but must NOT break manual "Generate" clicks in the Insights sidebar.
 * Clicking that button focuses the sidebar, so getActiveViewOfType(MarkdownView)
 * returns null even though the main-pane note is still the intended target. The
 * guard therefore resolves the active note in order — focused MarkdownView, then
 * the most recent leaf in the root split, then the active editor file — and never
 * an arbitrary iterateAllLeaves scan (which could surface a stale background note
 * after a switch).
 *
 * The shared obsidian mock exposes test hooks (setActiveView, setMostRecentLeaf,
 * activeEditor) that the real Workspace does not; tests reach them through an
 * `unknown` cast.
 */
interface MockWorkspace {
	setActiveView(view: MarkdownView | null): void;
	setMostRecentLeaf(leaf: WorkspaceLeaf | null): void;
	setLeaves(leaves: WorkspaceLeaf[]): void;
	activeEditor: MarkdownView | null;
	mostRecentLeafRoot: unknown;
	rootSplit: unknown;
}

interface RunnerInternals {
	activeNotePath(): string | null;
	findTargetMarkdownView(): MarkdownView | null;
	editorTextForPath(path: string): string | null;
	ensureRunNoteStillActive(runCtx: { notePath: string; skippedReason: string | null }): boolean;
}

function makeMarkdownView(path: string): MarkdownView {
	const view = new MarkdownView();
	view.file = new TFile(path);
	return view;
}

function makeLeaf(view: MarkdownView): WorkspaceLeaf {
	const leaf = new WorkspaceLeaf();
	leaf.view = view;
	return leaf;
}

describe('InsightsRunner active-note commit guard resolution', () => {
	it('resolves the focused MarkdownView first', () => {
		const app = new App();
		const runner = new InsightsRunner({
			app,
			store: new InsightsStore(),
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(makeMarkdownView('focused.md'));
		// A different root-split leaf must not win over the focused view.
		ws.setMostRecentLeaf(makeLeaf(makeMarkdownView('root.md')));

		const internals = runner as unknown as RunnerInternals;
		expect(internals.activeNotePath()).toBe('focused.md');
		expect(internals.findTargetMarkdownView()?.file?.path).toBe('focused.md');
	});

	it('falls back to the root-split most-recent leaf when the sidebar holds focus (manual Generate)', () => {
		// Sidebar focused: getActiveViewOfType(MarkdownView) is null, but the
		// main-pane note is still the run's target and must resolve so the manual
		// run is not blocked at commit.
		const app = new App();
		const runner = new InsightsRunner({
			app,
			store: new InsightsStore(),
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		const rootView = makeMarkdownView('main-pane.md');
		ws.setMostRecentLeaf(makeLeaf(rootView));
		ws.setLeaves([makeLeaf(makeMarkdownView('background.md'))]);

		const internals = runner as unknown as RunnerInternals;
		expect(internals.activeNotePath()).toBe('main-pane.md');
		expect(internals.findTargetMarkdownView()).toBe(rootView);
	});

	it('uses the active editor file only when a matching Markdown leaf exists', () => {
		const app = new App();
		const runner = new InsightsRunner({
			app,
			store: new InsightsStore(),
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		ws.setMostRecentLeaf(null);
		ws.activeEditor = makeMarkdownView('editor.md');
		const matching = makeLeaf(makeMarkdownView('editor.md'));
		ws.setLeaves([makeLeaf(makeMarkdownView('background.md')), matching]);

		expect((runner as unknown as RunnerInternals).findTargetMarkdownView()).toBe(matching.view);
	});

	it('does not select an arbitrary background Markdown leaf without an active target', () => {
		const app = new App();
		const runner = new InsightsRunner({
			app,
			store: new InsightsStore(),
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		ws.setMostRecentLeaf(null);
		ws.activeEditor = null;
		ws.setLeaves([makeLeaf(makeMarkdownView('background.md'))]);

		expect((runner as unknown as RunnerInternals).findTargetMarkdownView()).toBeNull();
	});

	it('scopes the root-split fallback to workspace.rootSplit', () => {
		const app = new App();
		const runner = new InsightsRunner({
			app,
			store: new InsightsStore(),
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		ws.setMostRecentLeaf(makeLeaf(makeMarkdownView('main-pane.md')));

		(runner as unknown as RunnerInternals).activeNotePath();

		// The fallback must ask for the root split specifically, not a broader
		// search that could return a sidebar or popout leaf.
		expect(ws.mostRecentLeafRoot).toBe(ws.rootSplit);
	});

	it('ignores a root leaf whose view is not a MarkdownView', () => {
		// A non-markdown root leaf (e.g. a PDF) must not satisfy the guard; only a
		// real MarkdownView with a file counts.
		const app = new App();
		const runner = new InsightsRunner({
			app,
			store: new InsightsStore(),
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		const nonMarkdownLeaf = new WorkspaceLeaf();
		nonMarkdownLeaf.view = null;
		ws.setMostRecentLeaf(nonMarkdownLeaf);
		ws.activeEditor = null;

		expect((runner as unknown as RunnerInternals).activeNotePath()).toBeNull();
	});

	it('falls back to the active editor file when no view or root leaf resolves', () => {
		const app = new App();
		const runner = new InsightsRunner({
			app,
			store: new InsightsStore(),
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		ws.setMostRecentLeaf(null);
		ws.activeEditor = makeMarkdownView('editor.md');

		expect((runner as unknown as RunnerInternals).activeNotePath()).toBe('editor.md');
	});

	it('returns null when no Markdown note can be identified', () => {
		const app = new App();
		const runner = new InsightsRunner({
			app,
			store: new InsightsStore(),
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		ws.setMostRecentLeaf(null);
		ws.activeEditor = null;

		expect((runner as unknown as RunnerInternals).activeNotePath()).toBeNull();
	});

	it('allows a run to commit when its note is still the resolved active note', () => {
		const app = new App();
		const store = new InsightsStore();
		const runner = new InsightsRunner({
			app,
			store,
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		// Sidebar focused, main-pane note resolved via the root-split fallback.
		ws.setActiveView(null);
		ws.setMostRecentLeaf(makeLeaf(makeMarkdownView('a.md')));
		ws.activeEditor = null;

		const runCtx: { notePath: string; skippedReason: string | null } = {
			notePath: 'a.md',
			skippedReason: null,
		};
		expect((runner as unknown as RunnerInternals).ensureRunNoteStillActive(runCtx)).toBe(true);
		expect(runCtx.skippedReason).toBeNull();
	});

	it('rejects a stale run when the active note has switched', () => {
		const app = new App();
		const store = new InsightsStore();
		const runner = new InsightsRunner({
			app,
			store,
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		// User switched the main pane from a.md to b.md; the sidebar is not
		// focused, so the focused MarkdownView is the new note.
		ws.setActiveView(makeMarkdownView('b.md'));
		ws.setMostRecentLeaf(null);
		ws.activeEditor = null;

		const runCtx: { notePath: string; skippedReason: string | null } = {
			notePath: 'a.md',
			skippedReason: null,
		};
		expect((runner as unknown as RunnerInternals).ensureRunNoteStillActive(runCtx)).toBe(false);
		expect(runCtx.skippedReason).toBeTruthy();
	});

	it('rejects a stale run when no Markdown note can be identified', () => {
		const app = new App();
		const store = new InsightsStore();
		const runner = new InsightsRunner({
			app,
			store,
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		ws.setMostRecentLeaf(null);
		ws.activeEditor = null;

		const runCtx: { notePath: string; skippedReason: string | null } = {
			notePath: 'a.md',
			skippedReason: null,
		};
		expect((runner as unknown as RunnerInternals).ensureRunNoteStillActive(runCtx)).toBe(false);
		expect(runCtx.skippedReason).toBeTruthy();
	});
});

/**
 * Editor-text resolution for the text-still-current commit guard.
 *
 * `editorTextForPath` feeds `ensureRunTextStillCurrent`, which blocks a run from
 * committing when the note's editor text has changed since the run started. When
 * the same note is open in multiple leaves (e.g. a main pane and a popout, or two
 * splits), the editors can hold diverged text: the foreground editor has the
 * user's latest edits while a background editor is stale. A plain
 * iterateAllLeaves scan returns whichever leaf it encounters first, so it could
 * read the stale background text, match the run's start text, and let an old run
 * commit against editor contents the user is no longer looking at.
 *
 * The fix prefers the view `findTargetMarkdownView` resolves — the focused
 * MarkdownView, or the root-split most-recent leaf when the sidebar holds focus —
 * whenever that view is showing the requested path, falling back to the exact-path
 * leaf scan only when it does not. These regressions pin both resolution paths
 * against a two-leaves-same-path setup where a naive scan would read stale text.
 */
describe('InsightsRunner editor text resolution (same note in multiple leaves)', () => {
	it('reads the focused target view text, not a stale background leaf', () => {
		const app = new App();
		const runner = new InsightsRunner({
			app,
			store: new InsightsStore(),
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;

		const focusedView = makeMarkdownView('same.md');
		focusedView.editor.getValue = () => 'focused text';
		const backgroundView = makeMarkdownView('same.md');
		backgroundView.editor.getValue = () => 'background text';

		// Background leaf first in iteration order, so a naive scan reads the stale
		// background text rather than the focused editor's latest edits.
		ws.setLeaves([makeLeaf(backgroundView), makeLeaf(focusedView)]);
		ws.setActiveView(focusedView);

		expect(
			(runner as unknown as RunnerInternals).editorTextForPath('same.md'),
		).toBe('focused text');
	});

	it('reads the root-split most-recent target view when the sidebar holds focus', () => {
		// Manual "Generate" focuses the sidebar, so no MarkdownView is focused; the
		// run's target is the root-split most-recent leaf. With the same note open
		// in two leaves of diverging text, editorTextForPath must read the root
		// target, not an arbitrary background leaf.
		const app = new App();
		const runner = new InsightsRunner({
			app,
			store: new InsightsStore(),
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;

		const rootView = makeMarkdownView('same.md');
		rootView.editor.getValue = () => 'root text';
		const backgroundView = makeMarkdownView('same.md');
		backgroundView.editor.getValue = () => 'background text';

		ws.setActiveView(null);
		ws.setMostRecentLeaf(makeLeaf(rootView));
		// Background leaf first so a naive scan reads stale text.
		ws.setLeaves([makeLeaf(backgroundView), makeLeaf(rootView)]);

		expect(
			(runner as unknown as RunnerInternals).editorTextForPath('same.md'),
		).toBe('root text');
	});

	it('returns null when no leaf displays the requested path (null behavior preserved)', () => {
		// Null is preserved so the text-still-current guard still treats "no editor
		// found" as "do not block" — a run is never rejected just because its editor
		// scrolled out of the leaf set.
		const app = new App();
		const runner = new InsightsRunner({
			app,
			store: new InsightsStore(),
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		ws.setMostRecentLeaf(null);
		ws.setLeaves([makeLeaf(makeMarkdownView('other.md'))]);

		expect(
			(runner as unknown as RunnerInternals).editorTextForPath('missing.md'),
		).toBeNull();
	});
});
