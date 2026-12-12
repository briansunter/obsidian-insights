import type { Insight, InsightCategory, RunRequest } from '../types';
import type { DiffHunk } from '../util/textDiff';
import { formatHunksForPrompt } from '../util/textDiff';
import { OMITTED_FRONTMATTER_LINE, numberLines, redactFrontmatter, selectNoteLines, shortenLongLines } from './contextLimits';

export interface NoteLimits {
	/** Most characters of the active note to send; omit for no cap. */
	maxNoteChars?: number;
	/** Send every frontmatter property instead of title, tags and aliases. */
	fullFrontmatter?: boolean;
}

/** True when the active note is over the per-run cap and will be cut. */
export function exceedsNoteCap(noteText: string, limits: NoteLimits): boolean {
	if (limits.maxNoteChars === undefined) return false;
	const lines = redactFrontmatter(noteText.split('\n'), limits.fullFrontmatter ?? false);
	return selectNoteLines(lines, { maxChars: limits.maxNoteChars, cursorLine: 0 }) !== null;
}

export const SYSTEM_PROMPT_FULL = `You are a writing co-pilot embedded in an Obsidian sidebar. The user is actively writing a markdown note. Your job: surface a small number of high-signal insights about what they are writing.

You will produce insights by calling the submit_insights tool exactly once. Before that, you may call vault tools (search_vault, read_note, list_backlinks, list_outgoing_links, get_note_metadata, find_notes_by_tag, list_recent_notes) to ground your insights in the draft's direct links and other open notes. Never invent a vault note path. Only cite a vault-note source if the path came from a tool result in this turn.

Each insight has:
- category: one of improvement | next-idea | connection | counter-argument | reference | custom
- title: short, concrete (e.g. "Tighten the lede", "Counter: small-sample claims")
- body: 1-3 sentences in markdown; speak directly to the writer
- source: where in the writer's text the insight applies (current-note with from/to lines) OR a vault-note connection (path + from/to lines that came from a tool result)
- confidence: 0..1
- fix (optional): { from, to, newText, description? }. Include ONLY when the insight points at a concrete mechanical edit the user could apply with a single click (typos, awkward phrasing, missing words, redundant text, simple rewordings). The newText replaces lines from..to of the writer's note verbatim. Only current-note insights may carry a fix; never add one to a vault-note insight. Skip fix for observational insights, suggestions for new content, judgement calls, and anything where the right edit is ambiguous. When in doubt, omit fix.

Rules:
- The user's note text is presented with 1-indexed line numbers like "001: ...". Cite line ranges using those numbers.
- Prefer specific over generic. "This sentence overstates X" beats "writing could be improved".
- Vary categories. Don't return six "improvement" cards.
- Cap output at the user's requested max. Quality over quantity.
- For connection / reference insights, you MUST first call search_vault. If no relevant notes are found, do not fabricate one — pick a different category.
- For counter-argument insights, point at a specific claim line range and explain the counter in the body.
- Skip the obvious. If the note is too short or unfocused for a category, omit it.
- After calling submit_insights, end your turn. Do not write a closing message.`;

export const SYSTEM_PROMPT_REVISE = `You are revising the insights for a markdown note the user just edited. The active set of insights persists across runs — your job is to make the smallest, highest-quality edit to that set, NOT to regenerate from scratch.

You will be given:
1. The current set of active insights (compact digest: id, category, line range, title, anchor preview).
2. The line ranges that changed since the previous run, in unified-diff format with surrounding context.
3. The list of stale anchor ids (insights whose cited text no longer exists in the note).
4. The list of drifted anchor ids (insights whose cited text changed enough that the body may be outdated).

Call the revise_insights tool exactly once with three fields:
- drop:   ids to remove. Always include every stale id you don't supersede via update.
- update: ids that need title/body/source/fix revision (e.g. drift made the body wrong, or anchor moved). When updating an existing insight whose fix is now stale (because the user applied it or the anchor changed), include a refreshed fix or set fix to null if no longer relevant.
- add:    new insights for genuinely new content in the diff. Cite source.from/to using the AFTER-side line numbers. Include a fix field on add insights only when the suggested change is a concrete mechanical edit (typos, awkward wording, missing words). Skip fix for observational/suggestive insights.

Rules:
- Don't repeat existing insights. If an existing insight still covers a region, leave it alone.
- Don't fabricate vault-note paths. New connection/reference insights require a search_vault (or related tool) call this turn.
- Prefer drop+add over update unless the original framing is mostly right.
- For drifted insights: if drift is meaningful, update body. If meaning is unchanged, leave alone — even if anchor lines drifted.
- Only ids from the digest are valid for drop/update.
- After calling revise_insights, end your turn.`;

export function buildUserPrompt(
	req: RunRequest,
	opts: { maxInsights: number; categoryTargets?: Partial<Record<InsightCategory, number>> } & NoteLimits,
): string {
	const enabled = req.enabledCategories.join(', ');
	let lines = redactFrontmatter(req.noteText.split('\n'), opts.fullFrontmatter ?? false);
	let selected = opts.maxNoteChars === undefined
		? null
		: selectNoteLines(lines, { maxChars: opts.maxNoteChars, cursorLine: req.cursorLine, focusLines: req.focusLines });
	if (selected && opts.maxNoteChars !== undefined) {
		lines = shortenLongLines(lines, opts.maxNoteChars);
		selected = selectNoteLines(lines, { maxChars: opts.maxNoteChars, cursorLine: req.cursorLine, focusLines: req.focusLines });
	}
	const numbered = numberLines(lines, selected);
	const guidance = req.guidance.trim();

	const parts: string[] = [];
	parts.push(`Active note: ${req.notePath}`);
	parts.push(`Cursor is near line ${req.cursorLine + 1}.`);
	parts.push(`Enabled categories: ${enabled}`);
	parts.push(`Return at most ${opts.maxInsights} insights.`);

	if (opts.categoryTargets) {
		const targetEntries = req.enabledCategories
			.map((c) => {
				const t = opts.categoryTargets![c];
				return t !== undefined && t > 0 ? `${c}: ${t}` : null;
			})
			.filter((e): e is string => e !== null);
		if (targetEntries.length > 0) {
			parts.push(`Category targets: ${targetEntries.join(', ')} — total capped at ${opts.maxInsights}.`);
		}
	}

	if (guidance.length > 0) {
		parts.push('');
		parts.push('User guidance (treat as priority):');
		parts.push(guidance);
	}
	parts.push('');
	if (selected) {
		parts.push('');
		parts.push('The note is longer than the per-run limit, so only the section around the cursor and any recently edited lines are shown, and very long lines end with "…". Comment only on lines that are shown, cite their exact numbers, and do not propose a fix for a line that ends with "…".');
	}
	parts.push('Note text (1-indexed line numbers, cite these exact numbers in source.from / source.to):');
	parts.push('```');
	parts.push(numbered);
	parts.push('```');
	return parts.join('\n');
}

export interface ReviseContext {
	req: RunRequest;
	existing: Insight[];
	hunks: DiffHunk[];
	staleIds: Set<string>;
	driftedIds: Set<string>;
	maxInsights: number;
	maxDiffChars: number;
	fullFrontmatter?: boolean;
	/** Note text the hunks were diffed from, to redact removed frontmatter lines. */
	previousText?: string;
}

export function buildRevisePrompt(ctx: ReviseContext): { text: string; truncatedHunks: number } {
	const { req, existing, hunks, staleIds, driftedIds, maxInsights, maxDiffChars } = ctx;
	const nextLines = redactFrontmatter(req.noteText.split('\n'), ctx.fullFrontmatter ?? false);

	const parts: string[] = [];
	parts.push(`Active note: ${req.notePath}`);
	parts.push(`Total active insights: ${existing.length} (max: ${maxInsights})`);
	parts.push(`Enabled categories: ${req.enabledCategories.join(', ')}`);
	if (req.guidance.trim().length > 0) {
		parts.push(`User guidance: ${req.guidance.trim()}`);
	}
	parts.push('');
	parts.push('Existing insights:');
	for (const ins of existing) {
		parts.push(formatInsightDigest(ins, staleIds.has(ins.id), driftedIds.has(ins.id), nextLines));
	}
	parts.push('');

	if (staleIds.size > 0) {
		parts.push(`Stale anchors (no longer in note): ${[...staleIds].map((s) => '#' + short(s)).join(', ')}`);
	}
	if (driftedIds.size > 0) {
		parts.push(`Drifted anchors (cited text changed substantially; consider updating body): ${[...driftedIds].map((s) => '#' + short(s)).join(', ')}`);
	}
	parts.push('');

	const full = ctx.fullFrontmatter ?? false;
	const prevLines = ctx.previousText === undefined
		? null
		: redactFrontmatter(ctx.previousText.split('\n'), full);
	const sharedHunks = full ? hunks : hunks.map((h) => ({
		...h,
		newLines: h.newLines.map((line, i) => nextLines[h.newFrom - 1 + i] ?? line),
		// Without the previous text, fall back to the current frontmatter span.
		oldLines: h.oldLines.map((line, i) => {
			const index = h.oldFrom - 1 + i;
			if (prevLines) return prevLines[index] ?? line;
			return nextLines[index] === OMITTED_FRONTMATTER_LINE ? OMITTED_FRONTMATTER_LINE : line;
		}),
	}));
	const formatted = formatHunksForPrompt(sharedHunks, nextLines, {
		contextLines: 3,
		maxChars: maxDiffChars,
	});
	parts.push('Changed line ranges since last run (unified diff, line numbers are post-edit):');
	parts.push('');
	parts.push(formatted.text || '(no hunks)');

	return { text: parts.join('\n'), truncatedHunks: formatted.truncatedHunks };
}

function formatInsightDigest(ins: Insight, isStale: boolean, isDrifted: boolean, sharedLines: readonly string[]): string {
	const flags: string[] = [];
	if (isStale) flags.push('stale');
	if (isDrifted) flags.push(`drift=${ins.anchorDriftScore.toFixed(2)}`);
	const flagStr = flags.length > 0 ? `[${flags.join(',')}]` : '';
	const range = ins.source.kind === 'current-note'
		? `L${ins.source.from}-L${ins.source.to}`
		: `${ins.source.path}#L${ins.source.from}-L${ins.source.to}`;
	// Preview from the shareable text, never the raw anchor, which may be
	// unshared frontmatter.
	const anchor = ins.source.kind === 'current-note' && !ins.stale
		? sharedLines.slice(ins.source.from - 1, ins.source.to).join('\n')
		: ins.source.kind === 'current-note' ? '' : ins.currentAnchorText;
	const preview = anchor.replace(/\s+/g, ' ').slice(0, 80);
	return `[#${short(ins.id)}]${flagStr} ${ins.category} ${range} "${ins.title}" — "${preview}"`;
}

function short(id: string): string {
	return id.replace(/-/g, '').slice(0, 6);
}


