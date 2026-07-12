import { generateText } from 'ai';
import { MarkdownView, TFile, type App } from 'obsidian';
import type { Insight, InsightFix } from '../types';
import type { InsightsSettings } from '../settings';
import { pickModel } from './provider';
import { clamp, findExactInLines, findFuzzyInLines } from '../util/anchors';
import { findMarkdownViewForPath } from '../ui/markdownView';
import { createAbortError, isAbortError } from '../util/abort';

const APPLY_SYSTEM_PROMPT = `You are an inline code-and-prose editor. You will be shown an insight describing a needed change, plus the LITERAL CURRENT CONTENT of the lines the insight points at. The user may have edited that content since the insight was generated — always work from the current content, not the original.

Rules:
- Output ONLY the rewritten content. No prose, no explanation, no quotes, no markdown code fences.
- Apply the smallest surgical change that fulfills the insight. Don't reformat unrelated text.
- Preserve indentation, leading whitespace, and any list markers (-, *, 1., etc.) exactly.
- Keep blank lines as the user has them.
- If the insight describes a typo or specific replacement, only change those words/phrases — leave the rest of the content identical.
- If the user has already applied the suggested fix (the content already reflects what the insight asked for), output the current content unchanged.
- If the insight is impossible to apply or doesn't make sense for the current content, output the current content unchanged.`;

export interface AutoFixDeps {
	app: App;
	settings: InsightsSettings;
	insight: Insight;
	notePath: string;
	guidance?: string;
	signal?: AbortSignal;
}

export interface AutoFixResult {
	fix: InsightFix;
	anchorText: string;
}

export async function requestAutoFix(deps: AutoFixDeps): Promise<AutoFixResult | null> {
	const { app, settings, insight, notePath, guidance, signal } = deps;

	throwIfAborted(signal);
	const view = await openOrFindView(app, notePath, signal);
	if (!view) {
		console.warn('[insights] auto-fix: cannot open view for', notePath);
		return null;
	}

	throwIfAborted(signal);
	const lines = view.editor.getValue().split('\n');
	if (lines.length === 0) return null;

	const located = locateRange(lines, insight);
	if (!located) {
		console.warn('[insights] auto-fix: could not locate cited range in current note');
		return null;
	}

	const { from, to } = located;
	const currentContent = lines.slice(from - 1, to).join('\n');
	const ctxStart = Math.max(1, from - 4);
	const ctxEnd = Math.min(lines.length, to + 4);
	const surroundingBefore = ctxStart < from ? lines.slice(ctxStart - 1, from - 1).join('\n') : '';
	const surroundingAfter = to < ctxEnd ? lines.slice(to, ctxEnd).join('\n') : '';

	const promptParts: string[] = [
		`Insight to apply:`,
		`Title: ${insight.title}`,
		`Body: ${insight.body}`,
	];
	if (insight.fix?.description) {
		promptParts.push(`Originally suggested as: ${insight.fix.description}`);
	}
	if (guidance && guidance.trim().length > 0) {
		promptParts.push('');
		promptParts.push(`User guidance for this fix (treat as a hard constraint):`);
		promptParts.push(guidance.trim());
	}
	promptParts.push('');
	if (surroundingBefore) {
		promptParts.push('Lines BEFORE the cited range (do not include in output):');
		promptParts.push('```');
		promptParts.push(surroundingBefore);
		promptParts.push('```');
		promptParts.push('');
	}
	promptParts.push(
		`CURRENT content of the cited range (lines L${from}-L${to}). Rewrite this:`,
		'```',
		currentContent,
		'```',
	);
	if (surroundingAfter) {
		promptParts.push('');
		promptParts.push('Lines AFTER the cited range (do not include in output):');
		promptParts.push('```');
		promptParts.push(surroundingAfter);
		promptParts.push('```');
	}
	promptParts.push('');
	promptParts.push(
		'Output ONLY the rewritten replacement for the cited range. No prose, no markdown fences, no explanation.',
	);

	const prompt = promptParts.join('\n');

	let raw: string;
	try {
		throwIfAborted(signal);
		const result = await generateText({
			model: pickModel(settings),
			system: APPLY_SYSTEM_PROMPT,
			prompt,
			abortSignal: signal,
			maxTokens: Math.max(1, settings.maxTokens),
			temperature: 0.1,
		});
		throwIfAborted(signal);
		raw = result.text ?? '';
	} catch (err) {
		if (isAbortError(err) || signal?.aborted) throw err;
		console.warn('[insights] auto-fix: LLM call threw:', err);
		return null;
	}

	throwIfAborted(signal);
	const newText = stripCodeFences(raw);
	if (newText.length === 0 && currentContent.length > 0) {
		console.warn('[insights] auto-fix: model returned empty for non-empty range');
		return null;
	}

	if (normalizeLineEndings(newText) === normalizeLineEndings(currentContent)) {
		console.warn('[insights] auto-fix: model output identical to input — fix already applied or model declined');
		return null;
	}

	const description = insight.fix?.description ?? insight.title;
	return {
		fix: { from, to, newText, description },
		anchorText: currentContent,
	};
}

function locateRange(lines: string[], insight: Insight): { from: number; to: number } | null {
	const src = insight.source;
	const srcFrom = 'from' in src ? src.from : 1;
	const srcTo = 'to' in src ? src.to : srcFrom;
	const fallbackFrom = clamp(srcFrom, 1, lines.length);
	const fallbackTo = clamp(srcTo, fallbackFrom, lines.length);

	if (insight.currentAnchorText && insight.currentAnchorText.trim().length > 0) {
		const exact = findExactInLines(lines, insight.currentAnchorText, fallbackFrom);
		if (exact) return exact;
		const fuzzy = findFuzzyInLines(lines, insight.currentAnchorText, fallbackFrom, 0.4);
		if (fuzzy) return fuzzy;
		return null;
	}

	if (lines.length > 0) return { from: fallbackFrom, to: fallbackTo };
	return null;
}

async function openOrFindView(
	app: App,
	path: string,
	signal?: AbortSignal,
): Promise<MarkdownView | null> {
	throwIfAborted(signal);
	const existing = findMarkdownViewForPath(app, path);
	if (existing) return existing;

	const file = app.vault.getAbstractFileByPath(path);
	if (file instanceof TFile) {
		await app.workspace.openLinkText(path, '', false);
		throwIfAborted(signal);
		return findMarkdownViewForPath(app, path);
	}
	return null;
}

function throwIfAborted(signal?: AbortSignal): void {
	if (signal?.aborted) throw createAbortError(signal);
}

function stripCodeFences(s: string): string {
	const withoutBom = s.replace(/^\uFEFF/, '');
	const trimmed = withoutBom.trim();
	const fence = trimmed.match(/^```[a-zA-Z]*\n([\s\S]*?)\n```$/);
	if (fence) return fence[1] ?? '';
	return withoutBom.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
}

function normalizeLineEndings(s: string): string {
	return s.replace(/\r\n?/g, '\n');
}
