import { generateText } from 'ai';
import { TFile, type App } from 'obsidian';
import type { Insight, InsightFix } from '../types';
import type { InsightsSettings } from '../settings';
import { pickModel } from './provider';
import { findExactInLines, findFuzzyInLines } from '../util/anchors';
import { isValidCurrentNoteRange } from '../runner/runnerPredicates';
import { findMarkdownViewForPath } from '../ui/markdownView';
import { createAbortError, isAbortError } from '../util/abort';
import { redactFrontmatter } from './contextLimits';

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
	const view = findMarkdownViewForPath(app, notePath);
	const file = app.vault.getAbstractFileByPath(notePath);
	if (!(file instanceof TFile)) return null;
	const text = view ? view.editor.getValue() : await app.vault.cachedRead(file);
	throwIfAborted(signal);
	const lines = text.split('\n');

	const located = locateRange(lines, insight);
	if (!located) {
		console.warn('[insights] auto-fix: could not locate cited range in current note');
		return null;
	}

	const { from, to } = located;
	const shared = redactFrontmatter(lines, settings.sendFullFrontmatter);
	if (shared.slice(from - 1, to).some((line, i) => line !== lines[from - 1 + i])) {
		// The cited lines include frontmatter the user has not chosen to share.
		console.warn('[insights] auto-fix: cited lines include unshared frontmatter');
		return null;
	}
	const currentContent = lines.slice(from - 1, to).join('\n');
	if (currentContent.length > settings.maxNoteChars) {
		console.warn('[insights] auto-fix: cited lines exceed the per-run character limit');
		return null;
	}
	const ctxStart = Math.max(1, from - 4);
	const ctxEnd = Math.min(lines.length, to + 4);
	const surroundingBefore = ctxStart < from ? shared.slice(ctxStart - 1, from - 1).join('\n') : '';
	const surroundingAfter = to < ctxEnd ? shared.slice(to, ctxEnd).join('\n') : '';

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
			// The user is waiting on this one request: one retry, not the SDK's two.
			maxRetries: 1,
			maxOutputTokens: Math.max(1, settings.maxTokens),
			temperature: 0.1,
		});
		throwIfAborted(signal);
		if (result.finishReason !== 'stop') return null;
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
	const { from, to } = insight.source;
	if (insight.currentAnchorText?.trim()) {
		return findExactInLines(lines, insight.currentAnchorText, from)
			?? findFuzzyInLines(lines, insight.currentAnchorText, from, 0.4);
	}
	return isValidCurrentNoteRange({ from, to }, lines.length) ? { from, to } : null;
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
