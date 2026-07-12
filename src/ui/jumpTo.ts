import { MarkdownView, TFile, type App } from 'obsidian';
import { clamp } from '../util/anchors';
import { findMarkdownViewForPath } from './markdownView';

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
	let view = findMarkdownViewForPath(app, path);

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
			// Only accept the active view when it is actually the requested note —
			// never an arbitrary MarkdownView, which could be a different file left
			// focused after the open failed or opened the wrong thing.
			const active = app.workspace.getActiveViewOfType(MarkdownView);
			view = active && active.file?.path === path ? active : null;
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
