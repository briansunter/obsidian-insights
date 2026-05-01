import type { InsightCategory, RunRequest } from '../types';

export const SYSTEM_PROMPT = `You are a writing co-pilot embedded in an Obsidian sidebar. The user is actively writing a markdown note. Your job: surface a small number of high-signal insights about what they are writing.

You will produce insights by calling the submit_insights tool exactly once. Before that, you may call vault tools (search_vault, read_note, list_backlinks) to ground your insights in the user's other notes. Never invent a vault note path. Only cite a vault-note source if the path came from a tool result in this turn.

Each insight has:
- category: one of improvement | next-idea | connection | counter-argument | reference | custom
- title: short, concrete (e.g. "Tighten the lede", "Counter: small-sample claims")
- body: 1-3 sentences in markdown; speak directly to the writer
- source: where in the writer's text the insight applies (current-note with from/to lines) OR a vault-note connection (path + from/to lines that came from a tool result)
- confidence: 0..1

Rules:
- The user's note text is presented with 1-indexed line numbers like "001: ...". Cite line ranges using those numbers.
- Prefer specific over generic. "This sentence overstates X" beats "writing could be improved".
- Vary categories. Don't return six "improvement" cards.
- Cap output at the user's requested max. Quality over quantity.
- For connection / reference insights, you MUST first call search_vault. If no relevant notes are found, do not fabricate one — pick a different category.
- For counter-argument insights, point at a specific claim line range and explain the counter in the body.
- Skip the obvious. If the note is too short or unfocused for a category, omit it.
- After calling submit_insights, end your turn. Do not write a closing message.`;

export function buildUserPrompt(req: RunRequest, opts: { maxInsights: number }): string {
	const enabled = req.enabledCategories.join(', ');
	const numbered = numberLines(req.noteText);
	const guidance = req.guidance.trim();

	const parts: string[] = [];
	parts.push(`Active note: ${req.notePath}`);
	parts.push(`Cursor is near line ${req.cursorLine + 1}.`);
	parts.push(`Enabled categories: ${enabled}`);
	parts.push(`Return at most ${opts.maxInsights} insights.`);
	if (guidance.length > 0) {
		parts.push('');
		parts.push('User guidance (treat as priority):');
		parts.push(guidance);
	}
	parts.push('');
	parts.push('Note text (1-indexed line numbers, cite these exact numbers in source.from / source.to):');
	parts.push('```');
	parts.push(numbered);
	parts.push('```');
	return parts.join('\n');
}

function numberLines(text: string): string {
	const lines = text.split('\n');
	const width = String(lines.length).length;
	return lines
		.map((line, i) => `${String(i + 1).padStart(width, '0')}: ${line}`)
		.join('\n');
}

export function categoriesForGuidance(req: RunRequest): InsightCategory[] {
	return req.enabledCategories.length > 0
		? req.enabledCategories
		: (['improvement', 'next-idea', 'connection', 'counter-argument', 'reference'] as InsightCategory[]);
}
