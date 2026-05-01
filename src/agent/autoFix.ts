import { generateObject, generateText, type LanguageModel } from 'ai';
import { z } from 'zod';
import { MarkdownView, TFile, type App } from 'obsidian';
import type { Insight, InsightFix } from '../types';
import type { InsightsSettings } from '../settings';
import { pickModel } from './provider';

const AutoFixSchema = z.object({
	from: z.number().int().positive(),
	to: z.number().int().positive(),
	newText: z.string(),
	description: z.string().max(120).optional(),
});

const SYSTEM_PROMPT = `You convert a writing-insight description into a concrete textual edit. Output the smallest surgical edit that fulfills the insight.

Rules:
- "from" and "to" are 1-indexed line numbers, inclusive.
- "newText" is the LITERAL replacement text. Multi-line allowed. Preserve indentation/leading whitespace exactly. Empty string deletes the range.
- Don't expand scope beyond what the insight asks for.
- Don't reformat unrelated content.
- If the insight is too vague to make a deterministic fix, still produce your best guess.`;

const TEXT_MODE_INSTRUCTION = `\n\nRespond with ONLY a JSON object, no prose, no code fences, no markdown. Exact shape:
{"from": <integer>, "to": <integer>, "newText": "<string>", "description": "<short label>"}`;

export interface AutoFixDeps {
	app: App;
	settings: InsightsSettings;
	insight: Insight;
	notePath: string;
	signal?: AbortSignal;
}

export async function requestAutoFix(deps: AutoFixDeps): Promise<InsightFix | null> {
	const { insight, notePath } = deps;

	const noteText = await loadNoteText(deps.app, notePath);
	if (noteText === null) {
		console.warn('[insights] auto-fix: note not found:', notePath);
		return null;
	}
	const lines = noteText.split('\n');

	const src = insight.source;
	const srcFromRaw = 'from' in src ? src.from : 1;
	const srcToRaw = 'to' in src ? src.to : srcFromRaw;
	const from = Math.max(1, Math.min(srcFromRaw, lines.length));
	const to = Math.max(from, Math.min(srcToRaw, lines.length));
	const ctxStart = Math.max(1, from - 5);
	const ctxEnd = Math.min(lines.length, to + 5);

	const cited = lines.slice(from - 1, to).join('\n');
	const surrounding = lines
		.slice(ctxStart - 1, ctxEnd)
		.map((l, i) => {
			const lineNo = ctxStart + i;
			const marker = lineNo >= from && lineNo <= to ? '>' : ' ';
			return `${marker} ${pad(lineNo, lines.length)}: ${l}`;
		})
		.join('\n');

	const prompt = [
		`Insight to apply:`,
		`Category: ${insight.category}`,
		`Title: ${insight.title}`,
		`Body: ${insight.body}`,
		'',
		`Cited lines (L${from}-L${to}):`,
		'```',
		cited,
		'```',
		'',
		`Surrounding context (lines marked with > are the cited range):`,
		'```',
		surrounding,
		'```',
		'',
		`Produce a fix object: { from, to, newText, description? }.`,
		`from/to may equal the cited range, or expand/contract slightly if needed.`,
		`description is a short label for an "Apply" button (e.g. "Fix typo: fire → for").`,
	].join('\n');

	const model = pickModel(deps.settings);

	const stages: Array<() => Promise<InsightFix | null>> = [
		() => stageStructuredOutput(model, prompt, deps.signal),
		() => stageTextWithJson(model, prompt, deps.signal),
	];

	for (const [i, stage] of stages.entries()) {
		try {
			const result = await stage();
			if (result) {
				const cleaned = clampToBounds(result, lines.length);
				if (cleaned) {
					console.debug(`[insights] auto-fix succeeded via stage ${i + 1}`);
					return cleaned;
				}
			}
		} catch (err) {
			console.warn(`[insights] auto-fix stage ${i + 1} threw:`, err);
		}
	}

	return null;
}

async function stageStructuredOutput(
	model: LanguageModel,
	prompt: string,
	signal: AbortSignal | undefined,
): Promise<InsightFix | null> {
	const result = await generateObject({
		model,
		schema: AutoFixSchema,
		system: SYSTEM_PROMPT,
		prompt,
		abortSignal: signal,
		maxTokens: 800,
		temperature: 0.1,
	});
	return coerceFixObject(result.object);
}

async function stageTextWithJson(
	model: LanguageModel,
	prompt: string,
	signal: AbortSignal | undefined,
): Promise<InsightFix | null> {
	const result = await generateText({
		model,
		system: SYSTEM_PROMPT + TEXT_MODE_INSTRUCTION,
		prompt,
		abortSignal: signal,
		maxTokens: 800,
		temperature: 0.1,
	});
	const raw = result.text.trim();
	if (raw.length === 0) return null;
	const candidates = extractJsonCandidates(raw);
	for (const candidate of candidates) {
		try {
			const parsed = JSON.parse(candidate) as unknown;
			const coerced = coerceFixObject(parsed);
			if (coerced) return coerced;
		} catch {
			continue;
		}
	}
	return null;
}

function extractJsonCandidates(raw: string): string[] {
	const out: string[] = [];

	const stripped = raw
		.replace(/^```(?:json)?\s*/i, '')
		.replace(/\s*```\s*$/i, '')
		.trim();
	out.push(stripped);

	const firstBrace = raw.indexOf('{');
	const lastBrace = raw.lastIndexOf('}');
	if (firstBrace >= 0 && lastBrace > firstBrace) {
		out.push(raw.slice(firstBrace, lastBrace + 1));
	}

	return Array.from(new Set(out));
}

function coerceFixObject(raw: unknown): InsightFix | null {
	if (!raw || typeof raw !== 'object') return null;
	const o = raw as Record<string, unknown>;

	const fromRaw = o.from ?? o.start ?? o.line ?? o.lineFrom ?? o.startLine;
	const toRaw = o.to ?? o.end ?? o.lineTo ?? o.endLine ?? fromRaw;
	const newTextRaw =
		o.newText ?? o.text ?? o.replacement ?? o.content ?? o.body ?? o.replace ?? o.value;

	const from = typeof fromRaw === 'number' ? Math.max(1, Math.floor(fromRaw)) : null;
	const to = typeof toRaw === 'number' ? Math.max(from ?? 1, Math.floor(toRaw)) : from;
	const newText = typeof newTextRaw === 'string' ? newTextRaw : null;

	if (from === null || to === null || newText === null) return null;

	const description = typeof o.description === 'string' ? o.description.slice(0, 120) : undefined;
	return { from, to, newText, description };
}

function clampToBounds(fix: InsightFix, lineCount: number): InsightFix | null {
	if (lineCount === 0) return null;
	const from = Math.max(1, Math.min(fix.from, lineCount));
	const to = Math.max(from, Math.min(fix.to, lineCount));
	return { from, to, newText: fix.newText, description: fix.description };
}

async function loadNoteText(app: App, path: string): Promise<string | null> {
	let view: MarkdownView | null = null;
	app.workspace.iterateAllLeaves((leaf) => {
		if (view) return;
		if (leaf.view instanceof MarkdownView && leaf.view.file?.path === path) {
			view = leaf.view;
		}
	});
	if (view) return (view as MarkdownView).editor.getValue();

	const file = app.vault.getAbstractFileByPath(path);
	if (file instanceof TFile) {
		try {
			return await app.vault.cachedRead(file);
		} catch {
			return null;
		}
	}
	return null;
}

function pad(n: number, max: number): string {
	const w = String(max).length;
	return String(n).padStart(w, '0');
}
