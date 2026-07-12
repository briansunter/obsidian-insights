import { describe, it, expect } from 'vitest';
import { App, MarkdownView, TFile, WorkspaceLeaf } from 'obsidian';
import { preferredMarkdownView, findMarkdownViewForPath } from '../../src/ui/markdownView';

/**
 * Resolution coverage for the shared markdownView helpers.
 *
 * `preferredMarkdownView` resolves the note the user is acting on in priority
 * order — focused MarkdownView, then the most recent leaf in the root split,
 * then a Markdown leaf matching the active editor file — and never an arbitrary
 * iterateAllLeaves scan. This is the same ordering the runner uses, so citations,
 * fixes, and the "current note" fallback all agree.
 *
 * `findMarkdownViewForPath` returns that preferred view when its path matches
 * (so a citation targets the note the user is looking at, not an arbitrary
 * background duplicate of the same path), otherwise an exact iterateAllLeaves
 * match.
 *
 * The shared obsidian mock exposes test hooks (setActiveView, setMostRecentLeaf,
 * setLeaves, activeEditor) that the real Workspace does not; tests reach them
 * through an `unknown` cast.
 */
interface MockWorkspace {
	setActiveView(view: MarkdownView | null): void;
	setMostRecentLeaf(leaf: WorkspaceLeaf | null): void;
	setLeaves(leaves: WorkspaceLeaf[]): void;
	activeEditor: MarkdownView | null;
	mostRecentLeafRoot: unknown;
	rootSplit: unknown;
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

describe('preferredMarkdownView ordering', () => {
	it('resolves the focused MarkdownView first', () => {
		const app = new App();
		const ws = app.workspace as unknown as MockWorkspace;
		const focused = makeMarkdownView('focused.md');
		ws.setActiveView(focused);
		// A different root-split leaf must not win over the focused view.
		ws.setMostRecentLeaf(makeLeaf(makeMarkdownView('root.md')));

		expect(preferredMarkdownView(app)).toBe(focused);
	});

	it('falls back to the root-split most-recent leaf when nothing is focused', () => {
		// Sidebar focused: getActiveViewOfType(MarkdownView) is null, but the
		// main-pane note is still the intended target.
		const app = new App();
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		const rootView = makeMarkdownView('main-pane.md');
		ws.setMostRecentLeaf(makeLeaf(rootView));
		ws.setLeaves([makeLeaf(makeMarkdownView('background.md'))]);

		expect(preferredMarkdownView(app)).toBe(rootView);
	});

	it('falls back to the active editor file only when a matching Markdown leaf exists', () => {
		const app = new App();
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		ws.setMostRecentLeaf(null);
		ws.activeEditor = makeMarkdownView('editor.md');
		const matching = makeLeaf(makeMarkdownView('editor.md'));
		ws.setLeaves([makeLeaf(makeMarkdownView('background.md')), matching]);

		expect(preferredMarkdownView(app)).toBe(matching.view);
	});

	it('returns null when no Markdown target can be identified', () => {
		// No focused view, no root leaf, no active editor — and crucially, no
		// arbitrary background leaf is surfaced just because it exists.
		const app = new App();
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		ws.setMostRecentLeaf(null);
		ws.activeEditor = null;
		ws.setLeaves([makeLeaf(makeMarkdownView('background.md'))]);

		expect(preferredMarkdownView(app)).toBeNull();
	});

	it('scopes the root-split fallback to workspace.rootSplit', () => {
		const app = new App();
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		ws.setMostRecentLeaf(makeLeaf(makeMarkdownView('main-pane.md')));

		preferredMarkdownView(app);

		// The fallback must ask for the root split specifically, not a broader
		// search that could return a sidebar or popout leaf.
		expect(ws.mostRecentLeafRoot).toBe(ws.rootSplit);
	});

	it('ignores a root leaf whose view is not a MarkdownView with a file', () => {
		const app = new App();
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(null);
		const nonMarkdownLeaf = new WorkspaceLeaf();
		nonMarkdownLeaf.view = null;
		ws.setMostRecentLeaf(nonMarkdownLeaf);
		ws.activeEditor = null;

		expect(preferredMarkdownView(app)).toBeNull();
	});
});

describe('findMarkdownViewForPath duplicate-path selection', () => {
	it('returns the preferred view when its path matches, not an arbitrary background duplicate', () => {
		// Two leaves both display a.md. The focused one is the duplicate that
		// appears later in iterateAllLeaves; a naive first-match scan would pick
		// the background copy. The citation must target the one the user is on.
		const app = new App();
		const ws = app.workspace as unknown as MockWorkspace;
		const background = makeLeaf(makeMarkdownView('a.md'));
		const focused = makeMarkdownView('a.md');
		ws.setLeaves([background, makeLeaf(focused)]);
		ws.setActiveView(focused);

		expect(findMarkdownViewForPath(app, 'a.md')).toBe(focused);
		expect(findMarkdownViewForPath(app, 'a.md')).not.toBe(background.view);
	});

	it('returns the root-split preferred view when it matches the path (sidebar holds focus)', () => {
		// Same duplicate scenario, but focus is on the sidebar so resolution
		// falls to the root-split most-recent leaf. That leaf, not the
		// background copy, must be selected.
		const app = new App();
		const ws = app.workspace as unknown as MockWorkspace;
		const background = makeLeaf(makeMarkdownView('a.md'));
		const rootView = makeMarkdownView('a.md');
		ws.setLeaves([background, makeLeaf(rootView)]);
		ws.setActiveView(null);
		ws.setMostRecentLeaf(makeLeaf(rootView));

		expect(findMarkdownViewForPath(app, 'a.md')).toBe(rootView);
	});

	it('returns an exact iterateAllLeaves match when the preferred view is a different path', () => {
		// The user is looking at focused.md, but a fix targets other.md (an
		// explicit vault-note path). The preferred path does not match, so the
		// exact leaf for other.md is returned.
		const app = new App();
		const ws = app.workspace as unknown as MockWorkspace;
		const other = makeLeaf(makeMarkdownView('other.md'));
		ws.setLeaves([other]);
		ws.setActiveView(makeMarkdownView('focused.md'));

		expect(findMarkdownViewForPath(app, 'other.md')).toBe(other.view);
	});

	it('returns null when no leaf matches the requested path', () => {
		// A preferred view exists for another note, but the requested path is
		// not open anywhere — neither the preferred path nor any leaf matches.
		const app = new App();
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setLeaves([makeLeaf(makeMarkdownView('other.md'))]);
		ws.setActiveView(makeMarkdownView('focused.md'));

		expect(findMarkdownViewForPath(app, 'missing.md')).toBeNull();
	});

	it('does not match a path that only shares a suffix with the preferred path', () => {
		const app = new App();
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(makeMarkdownView('folder/a.md'));

		expect(findMarkdownViewForPath(app, 'a.md')).toBeNull();
	});
});
