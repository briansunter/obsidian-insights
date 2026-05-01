import { MarkdownView, TFile, type App } from 'obsidian';

function clamp(n: number, min: number, max: number): number {
	if (n < min) return min;
	if (n > max) return max;
	return n;
}

function findMarkdownLeafForPath(app: App, path: string): MarkdownView | null {
	let found: MarkdownView | null = null;
	app.workspace.iterateAllLeaves((leaf) => {
		if (found) return;
		const v = leaf.view;
		if (v instanceof MarkdownView && v.file?.path === path) {
			found = v;
		}
	});
	return found;
}

async function ensureSourceMode(view: MarkdownView): Promise<void> {
	const state = view.getState();
	if (state && state.mode === 'preview') {
		await view.setState({ ...state, mode: 'source' }, { history: false });
	}
}

function selectAndScroll(view: MarkdownView, fromOneIndexed: number, toOneIndexed: number): void {
	const editor = view.editor;
	const max = Math.max(0, editor.lineCount() - 1);
	const f = clamp(fromOneIndexed - 1, 0, max);
	const t = clamp(toOneIndexed - 1, f, max);
	const fromPos = { line: f, ch: 0 };
	const toPos = { line: t, ch: editor.getLine(t)?.length ?? 0 };

	editor.focus();
	editor.setCursor(fromPos);
	editor.setSelection(fromPos, toPos);
	editor.scrollIntoView({ from: fromPos, to: toPos }, true);
}

export async function jumpToPath(
	app: App,
	path: string,
	fromOneIndexed: number,
	toOneIndexed: number,
): Promise<void> {
	let view = findMarkdownLeafForPath(app, path);

	if (view) {
		await app.workspace.revealLeaf(view.leaf);
	} else {
		const file = app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) {
			const leaf = app.workspace.getLeaf(false);
			await leaf.openFile(file);
			view = leaf.view instanceof MarkdownView ? leaf.view : null;
		} else {
			await app.workspace.openLinkText(path, '', false);
			view = app.workspace.getActiveViewOfType(MarkdownView);
		}
	}

	if (!view) {
		console.warn('[insights] jump: no MarkdownView for path', path);
		return;
	}

	await ensureSourceMode(view);

	requestAnimationFrame(() => {
		if (view) selectAndScroll(view, fromOneIndexed, toOneIndexed);
	});
}
