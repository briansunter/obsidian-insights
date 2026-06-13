import { MarkdownView, Notice, TFile, type App } from 'obsidian';
import type { InsightFix } from '../types';
import { clamp, findExactInLines, findFuzzyInLines } from '../util/anchors';

export type ApplyResult = { ok: true } | { ok: false; reason: string };

let queue: Promise<unknown> = Promise.resolve();

export interface ApplyFixOptions {
	anchorText?: string;
	anchorRange?: { from: number; to: number };
	strictAnchor?: boolean;
}

export function applyFix(
	app: App,
	notePath: string,
	fix: InsightFix,
	opts: ApplyFixOptions = {},
): Promise<ApplyResult> {
	const task = queue.then(() => doApplyFix(app, notePath, fix, opts));
	queue = task.catch(() => undefined);
	return task;
}

async function doApplyFix(
	app: App,
	notePath: string,
	fix: InsightFix,
	opts: ApplyFixOptions,
): Promise<ApplyResult> {
	const file = app.vault.getAbstractFileByPath(notePath);
	if (!(file instanceof TFile)) {
		return { ok: false, reason: `Note not found: ${notePath}` };
	}

	let view = findMarkdownView(app, notePath);
	if (!view) {
		await app.workspace.openLinkText(notePath, '', false);
		view = findMarkdownView(app, notePath) ?? app.workspace.getActiveViewOfType(MarkdownView);
	} else {
		await app.workspace.revealLeaf(view.leaf);
	}

	if (!view) {
		return { ok: false, reason: 'Could not open the note for editing' };
	}

	const state = view.getState();
	if (state && state.mode === 'preview') {
		await view.setState({ ...state, mode: 'source' }, { history: false });
	}

	const editor = view.editor;
	const lineCount = editor.lineCount();

	let from = clamp(fix.from, 1, lineCount);
	let to = clamp(fix.to, from, lineCount);

	const anchorText = opts.anchorText?.trim().length ? opts.anchorText : null;
	if (anchorText) {
		const located = locateAnchor(editor, anchorText, from, opts.strictAnchor === true);
		if (!located) {
			return {
				ok: false,
				reason: opts.strictAnchor
					? 'Note changed while the fix was being generated. Click again to regenerate.'
					: 'Original content not found in the note — it may have been edited since this insight was generated. Regenerate to refresh.',
			};
		}
		const anchorFrom = opts.anchorRange?.from ?? fix.from;
		const delta = located.from - anchorFrom;
		from = clamp(fix.from + delta, 1, lineCount);
		to = clamp(fix.to + delta, from, lineCount);
	}

	const range = wholeLineRange(editor, from, to, fix.newText.length === 0);
	const replacement = withTrailingLineBreak(fix.newText, range.endsBeforeNextLine);

	editor.replaceRange(replacement, range.from, range.to);

	const cursorLine = clamp(
		from - 1 + Math.max(0, countReplacementLines(replacement) - 1),
		0,
		Math.max(0, editor.lineCount() - 1),
	);
	editor.setCursor({ line: cursorLine, ch: 0 });
	editor.scrollIntoView(
		{
			from: { line: from - 1, ch: 0 },
			to: { line: Math.max(from - 1, cursorLine), ch: 0 },
		},
		true,
	);

	new Notice('Insight applied. Cmd+Z to undo.', 3000);
	return { ok: true };
}

interface EditorLike {
	lineCount(): number;
	getLine(line: number): string;
}

function wholeLineRange(
	editor: EditorLike,
	from: number,
	to: number,
	deleting: boolean,
): {
	from: { line: number; ch: number };
	to: { line: number; ch: number };
	endsBeforeNextLine: boolean;
} {
	const lineCount = editor.lineCount();
	const start = from - 1;
	if (deleting && to === lineCount && from > 1) {
		return {
			from: { line: from - 2, ch: editor.getLine(from - 2)?.length ?? 0 },
			to: { line: to - 1, ch: editor.getLine(to - 1)?.length ?? 0 },
			endsBeforeNextLine: false,
		};
	}
	if (to < lineCount) {
		return {
			from: { line: start, ch: 0 },
			to: { line: to, ch: 0 },
			endsBeforeNextLine: true,
		};
	}
	return {
		from: { line: start, ch: 0 },
		to: { line: to - 1, ch: editor.getLine(to - 1)?.length ?? 0 },
		endsBeforeNextLine: false,
	};
}

function withTrailingLineBreak(text: string, needed: boolean): string {
	if (!needed || text.length === 0 || text.endsWith('\n')) return text;
	return text + '\n';
}

function countReplacementLines(text: string): number {
	if (text.length === 0) return 0;
	return text.endsWith('\n') ? text.split('\n').length - 1 : text.split('\n').length;
}

function locateAnchor(
	editor: EditorLike,
	anchorText: string,
	preferLine: number,
	strict: boolean,
): { from: number; to: number } | null {
	const lineCount = editor.lineCount();
	const lines = Array.from({ length: lineCount }, (_, i) => editor.getLine(i));
	const exact = findExactInLines(lines, anchorText, preferLine);
	if (exact) return exact;
	if (strict) return null;
	return findFuzzyInLines(lines, anchorText, preferLine, 0.4);
}

function findMarkdownView(app: App, path: string): MarkdownView | null {
	let found: MarkdownView | null = null;
	app.workspace.iterateAllLeaves((leaf) => {
		if (found) return;
		if (leaf.view instanceof MarkdownView && leaf.view.file?.path === path) {
			found = leaf.view;
		}
	});
	return found;
}
