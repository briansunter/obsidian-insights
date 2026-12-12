import { Notice, type App } from 'obsidian';
import type { InsightFix } from '../types';
import { clamp, findExactInLines, findFuzzyInLines } from '../util/anchors';
import { isValidCurrentNoteRange } from '../runner/runnerPredicates';
import { openMarkdownForFix } from './markdownView';

export type ApplyResult = { ok: true } | { ok: false; reason: string };

let queue: Promise<unknown> = Promise.resolve();

export interface ApplyFixOptions {
	anchorText?: string;
	anchorRange?: { from: number; to: number };
	strictAnchor?: boolean;
	signal?: AbortSignal;
}

export function applyFix(
	app: App,
	notePath: string,
	fix: InsightFix,
	opts: ApplyFixOptions = {},
): Promise<ApplyResult> {
	const task = queue.then(() => {
		if (opts.signal?.aborted) return cancelledResult();
		return doApplyFix(app, notePath, fix, opts);
	});
	queue = task.catch(() => undefined);
	return task;
}

async function doApplyFix(
	app: App,
	notePath: string,
	fix: InsightFix,
	opts: ApplyFixOptions,
): Promise<ApplyResult> {
	if (opts.signal?.aborted) return cancelledResult();
	const view = await openMarkdownForFix(app, notePath);
	if (!view) {
		return { ok: false, reason: 'Could not open the note for editing' };
	}

	if (opts.signal?.aborted) return cancelledResult();
	const state = view.getState();
	if (state && state.mode === 'preview') {
		await view.setState({ ...state, mode: 'source' }, { history: false });
		if (opts.signal?.aborted) return cancelledResult();
	}

	if (view.file?.path !== notePath) return { ok: false, reason: 'The open note changed. Try again.' };
	const editor = view.editor;
	const lineCount = editor.lineCount();

	let { from, to } = fix;

	const anchorText = opts.anchorText;
	const anchorFrom = opts.anchorRange?.from ?? fix.from;
	// Strict mode must fail closed: without anchor text there is nothing to
	// verify, and the edit would replace lines by number alone.
	if (opts.strictAnchor && anchorText === undefined) {
		return { ok: false, reason: 'The cited text could not be verified. Generate a new fix.' };
	}
	if (opts.strictAnchor && !anchorText!.trim()) {
		// Blank lines are indistinguishable. Only accept the original position.
		if (!isValidCurrentNoteRange({ from, to }, lineCount)) return { ok: false, reason: 'The cited lines have changed.' };
		const actual = Array.from({ length: to - from + 1 }, (_, i) => editor.getLine(from - 1 + i)).join('\n');
		if (actual !== anchorText) return { ok: false, reason: 'The cited lines have changed.' };
	} else if (anchorText?.trim()) {
		const located = locateAnchor(editor, anchorText, anchorFrom, opts.strictAnchor === true);
		if (!located) return { ok: false, reason: 'The cited text has changed. Generate a new fix.' };
		const delta = located.from - anchorFrom;
		from += delta;
		to += delta;
	}
	if (!isValidCurrentNoteRange({ from, to }, lineCount)) {
		return { ok: false, reason: 'The fix falls outside this note. Generate a new fix.' };
	}

	const range = wholeLineRange(editor, from, to, fix.newText.length === 0);
	const replacement = withTrailingLineBreak(fix.newText, range.endsBeforeNextLine);

	if (opts.signal?.aborted) return cancelledResult();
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

	// The edit is already committed. A focus error must not present it as retryable.
	try {
		await app.workspace.revealLeaf(view.leaf);
	} catch (err) {
		console.warn('[insights] could not reveal the edited note', err);
	}
	new Notice('Insight applied. Use Undo to revert.', 3000);
	return { ok: true };
}

function cancelledResult(): ApplyResult {
	return { ok: false, reason: 'Fix cancelled.' };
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
