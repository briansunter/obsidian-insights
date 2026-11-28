import { MarkdownView, TFile, type App } from 'obsidian';

/**
 * Resolve the MarkdownView the user is most likely acting on, in priority order:
 *   1. the focused MarkdownView, when it carries a file,
 *   2. the most recently active leaf in the root split, when it is a MarkdownView
 *      with a file (the main-pane note when a sidebar control has stolen focus),
 *   3. a Markdown leaf matching the workspace's activeEditor file (the file
 *      Obsidian still tracks when no view is focused),
 *   4. otherwise null.
 *
 * Scoped on purpose — never an arbitrary iterateAllLeaves scan, which could
 * surface a stale background note after a switch. This mirrors the resolution
 * the runner uses (InsightsRunner.findTargetMarkdownView), so citations, fixes,
 * and runs all agree on which note "current note" means.
 */
export function preferredMarkdownView(app: App): MarkdownView | null {
	const workspace = app.workspace;

	// 1. The focused Markdown view, when one has focus.
	const active = workspace.getActiveViewOfType(MarkdownView);
	if (active && active.file) return active;

	// 2. Clicking a control in the Insights sidebar focuses the sidebar, so
	//    getActiveViewOfType(MarkdownView) returns null even though the main-pane
	//    note is still the intended target. The most recently active leaf in the
	//    root split is that note — scoped to the root split on purpose, never an
	//    arbitrary iterateAllLeaves scan that could surface a stale background note.
	const rootLeaf = workspace.getMostRecentLeaf(workspace.rootSplit);
	const rootView = rootLeaf?.view;
	if (rootView instanceof MarkdownView && rootView.file) {
		return rootView;
	}

	// 3. Last resort: the workspace retains an active editor file even when no
	//    view is focused. Resolve the Markdown leaf that displays that file so we
	//    have a real editor — matching on path, not the arbitrary first leaf.
	const editorFile = workspace.activeEditor?.file;
	if (editorFile) {
		let match: MarkdownView | null = null;
		workspace.iterateAllLeaves((leaf) => {
			if (match) return;
			const view = leaf.view;
			if (view instanceof MarkdownView && view.file && view.file.path === editorFile.path) {
				match = view;
			}
		});
		if (match) return match;
	}

	return null;
}

/**
 * Find the MarkdownView displaying a specific note path. Returns the preferred
 * view (see {@link preferredMarkdownView}) when its path already matches, so a
 * citation or fix targets the note the user is actually looking at rather than
 * an arbitrary background duplicate of the same path; otherwise an exact path
 * match from iterateAllLeaves; otherwise null.
 */
export function findMarkdownViewForPath(app: App, path: string): MarkdownView | null {
	const preferred = preferredMarkdownView(app);
	if (preferred?.file?.path === path) return preferred;

	let found: MarkdownView | null = null;
	app.workspace.iterateAllLeaves((leaf) => {
		if (found) return;
		const view = leaf.view;
		if (view instanceof MarkdownView && view.file?.path === path) {
			found = view;
		}
	});
	return found;
}

/** Keep the originating sidebar active until the user-requested edit is complete. */
export async function openMarkdownForFix(app: App, path: string): Promise<MarkdownView | null> {
	const existing = findMarkdownViewForPath(app, path);
	if (existing) return existing;
	const file = app.vault.getAbstractFileByPath(path);
	if (!(file instanceof TFile) || file.extension.toLowerCase() !== 'md') return null;
	const origin = preferredMarkdownView(app)?.leaf;
	const leaf = app.workspace.getLeaf('tab');
	// Obsidian may immediately activate a newly allocated tab. Keep the original
	// note selected until the fix commits, so opening its target cannot cancel it.
	if (origin) app.workspace.setActiveLeaf(origin, { focus: false });
	await leaf.openFile(file, { active: false });
	if (leaf.isDeferred) await leaf.loadIfDeferred();
	return leaf.view instanceof MarkdownView && leaf.view.file?.path === path ? leaf.view : null;
}
