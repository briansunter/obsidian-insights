import { MarkdownView, type App } from 'obsidian';

export function findMarkdownView(app: App, path: string): MarkdownView | null {
	let found: MarkdownView | null = null;
	app.workspace.iterateAllLeaves((leaf) => {
		if (found) return;
		if (leaf.view instanceof MarkdownView && leaf.view.file?.path === path) {
			found = leaf.view;
		}
	});
	return found;
}

export function firstMarkdownPath(app: App): string | null {
	let found: string | null = null;
	app.workspace.iterateAllLeaves((leaf) => {
		if (found) return;
		if (leaf.view instanceof MarkdownView && leaf.view.file?.path) {
			found = leaf.view.file.path;
		}
	});
	return found;
}
