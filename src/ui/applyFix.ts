import { MarkdownView, Notice, TFile, type App } from 'obsidian';
import type { InsightFix } from '../types';
import { driftScore } from '../util/levenshtein';

export type ApplyResult = { ok: true } | { ok: false; reason: string };

let queue: Promise<unknown> = Promise.resolve();

export function applyFix(
	app: App,
	notePath: string,
	fix: InsightFix,
	opts: { anchorText?: string } = {},
): Promise<ApplyResult> {
	const task = queue.then(() => doApplyFix(app, notePath, fix, opts));
	queue = task.catch(() => undefined);
	return task;
}

async function doApplyFix(
	app: App,
	notePath: string,
	fix: InsightFix,
	opts: { anchorText?: string },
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
		const located = locateAnchor(editor, anchorText, from);
		if (!located) {
			return {
				ok: false,
				reason:
					'Original content not found in the note — it may have been edited since this insight was generated. Regenerate to refresh.',
			};
		}
		from = located.from;
		to = located.to;
	}

	const fromPos = { line: from - 1, ch: 0 };
	const toPos = { line: to - 1, ch: editor.getLine(to - 1)?.length ?? 0 };

	editor.replaceRange(fix.newText, fromPos, toPos);

	const newToLine =
		from - 1 + (fix.newText === '' ? 0 : fix.newText.split('\n').length - 1);
	editor.setCursor({ line: Math.max(0, newToLine), ch: 0 });
	editor.scrollIntoView(
		{
			from: { line: from - 1, ch: 0 },
			to: { line: Math.max(from - 1, newToLine), ch: 0 },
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

function locateAnchor(
	editor: EditorLike,
	anchorText: string,
	preferLine: number,
): { from: number; to: number } | null {
	const exact = findExactAnchor(editor, anchorText, preferLine);
	if (exact) return exact;
	return findFuzzyAnchor(editor, anchorText, preferLine);
}

function findExactAnchor(
	editor: EditorLike,
	anchorText: string,
	preferLine: number,
): { from: number; to: number } | null {
	const anchorLines = anchorText.split('\n');
	const first = anchorLines[0];
	if (first === undefined) return null;
	const lineCount = editor.lineCount();
	const matches: number[] = [];
	for (let i = 0; i < lineCount; i++) {
		if (editor.getLine(i) !== first) continue;
		let allMatch = true;
		for (let k = 1; k < anchorLines.length; k++) {
			if (editor.getLine(i + k) !== anchorLines[k]) {
				allMatch = false;
				break;
			}
		}
		if (allMatch) matches.push(i + 1);
	}
	if (matches.length === 0) return null;
	matches.sort((a, b) => Math.abs(a - preferLine) - Math.abs(b - preferLine));
	const start = matches[0]!;
	return { from: start, to: start + anchorLines.length - 1 };
}

function findFuzzyAnchor(
	editor: EditorLike,
	anchorText: string,
	preferLine: number,
	maxDriftScore = 0.4,
): { from: number; to: number } | null {
	const anchorLines = anchorText.split('\n');
	const lineCount = editor.lineCount();
	const span = anchorLines.length;
	let best: { line: number; score: number } | null = null;
	for (let i = 0; i < lineCount - span + 1; i++) {
		const candidate = [];
		for (let k = 0; k < span; k++) candidate.push(editor.getLine(i + k));
		const candText = candidate.join('\n');
		const drift = driftScore(anchorText, candText);
		if (drift > maxDriftScore) continue;
		const distance = Math.abs(i + 1 - preferLine);
		const score = drift + distance / Math.max(lineCount, 1);
		if (!best || score < best.score) best = { line: i + 1, score };
	}
	if (!best) return null;
	return { from: best.line, to: best.line + span - 1 };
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

function clamp(n: number, min: number, max: number): number {
	if (n < min) return min;
	if (n > max) return max;
	return n;
}
