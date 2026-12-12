/**
 * What a run may send to the provider: frontmatter redaction, the per-run cap
 * on the active note, and the cap on related-note excerpts. Pure helpers so the
 * prompt builders and vault tools apply exactly the same rules.
 */

/** Frontmatter keys sent by default. Everything else stays in the vault. */
export const SHARED_FRONTMATTER_KEYS = new Set(['title', 'tags', 'aliases']);

/** Placeholder for a withheld line. Keeps line numbers stable for citations. */
export const OMITTED_FRONTMATTER_LINE = '(frontmatter field not shared)';

export interface ExcerptLimits {
	/** Maximum characters of note text returned by one tool result. */
	maxExcerptChars: number;
	/** Send every frontmatter property instead of title, tags and aliases. */
	fullFrontmatter: boolean;
}

/** Zero-based index of the closing frontmatter delimiter, or -1 when there is none. */
export function frontmatterEnd(lines: readonly string[]): number {
	if (lines.length === 0 || lines[0]!.replace(/^\uFEFF/, '').trimEnd() !== '---') return -1;
	for (let i = 1; i < lines.length; i++) {
		const line = lines[i]!.trimEnd();
		if (line === '---' || line === '...') return i;
	}
	return -1;
}

/**
 * Replaces frontmatter lines that belong to keys other than title, tags and
 * aliases with a placeholder. The delimiters and line count are unchanged, so
 * line numbers stay valid. An unterminated block is left alone (it is not
 * frontmatter to Obsidian either).
 */
export function redactFrontmatter(lines: readonly string[], fullFrontmatter: boolean): string[] {
	const end = frontmatterEnd(lines);
	if (fullFrontmatter || end < 0) return [...lines];
	const out = [...lines];
	let keep = false;
	for (let i = 1; i < end; i++) {
		const line = lines[i]!;
		const key = /^([^\s#:][^:]*?)\s*:/.exec(line);
		if (key && !/^\s/.test(line)) {
			keep = SHARED_FRONTMATTER_KEYS.has(key[1]!.trim().replace(/^["']|["']$/g, '').toLowerCase());
		} else if (line.trim() === '') {
			continue;
		}
		if (!keep) out[i] = OMITTED_FRONTMATTER_LINE;
	}
	return out;
}

/** Keeps only title, tags and aliases unless the full frontmatter is allowed. */
export function shareableFrontmatter(
	frontmatter: Record<string, unknown> | undefined,
	fullFrontmatter: boolean,
): Record<string, unknown> {
	if (!frontmatter) return {};
	if (fullFrontmatter) return frontmatter;
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(frontmatter)) {
		if (SHARED_FRONTMATTER_KEYS.has(key.toLowerCase())) out[key] = value;
	}
	return out;
}

function lineCost(line: string): number {
	return line.length + 1;
}

/**
 * Chooses which 0-based lines of an over-long note to send: windows that grow
 * evenly around the cursor and each recently edited line until the character
 * budget is spent. Returns null when the whole note fits.
 */
export function selectNoteLines(
	lines: readonly string[],
	opts: { maxChars: number; cursorLine: number; focusLines?: readonly number[] },
): Set<number> | null {
	// The last line has no trailing line break.
	const total = lines.reduce((sum, line) => sum + lineCost(line), 0) - 1;
	if (total <= opts.maxChars) return null;

	const clamp = (n: number) => Math.max(0, Math.min(lines.length - 1, n));
	const centers = [...new Set([opts.cursorLine, ...(opts.focusLines ?? [])].map(clamp))];
	const chosen = new Set<number>();
	let used = 0;
	const take = (i: number): boolean => {
		if (i < 0 || i >= lines.length || chosen.has(i)) return true;
		const cost = lineCost(lines[i]!);
		if (used + cost > opts.maxChars) return false;
		chosen.add(i);
		used += cost;
		return true;
	};

	for (const c of centers) take(c);
	const frontier = centers.map((c) => ({ up: c - 1, down: c + 1, open: true }));
	let anyOpen = true;
	while (anyOpen) {
		anyOpen = false;
		for (const f of frontier) {
			if (!f.open) continue;
			let grew = false;
			if (f.down < lines.length && take(f.down)) {
				f.down++;
				grew = true;
			}
			if (f.up >= 0 && take(f.up)) {
				f.up--;
				grew = true;
			}
			if (grew) anyOpen = true;
			else f.open = false;
		}
	}
	return chosen;
}

/**
 * Shortens any single line longer than half the cap, so one huge paragraph
 * (for example the one holding the cursor) is cut instead of being skipped
 * entirely. Only used once a note is over the cap.
 */
export function longLineLimit(maxChars: number): number {
	return Math.max(1, Math.floor(maxChars / 2));
}

export function shortenLongLines(lines: readonly string[], maxChars: number): string[] {
	const limit = longLineLimit(maxChars);
	return lines.map((line) => (line.length > limit ? line.slice(0, limit - 1) + '…' : line));
}

/**
 * Formats lines as "NNN: text" with 1-indexed numbers. Lines not in `include`
 * collapse into a single "lines a–b not sent" marker per gap.
 */
export function numberLines(lines: readonly string[], include: Set<number> | null = null): string {
	const width = String(lines.length).length;
	const out: string[] = [];
	let gapStart = -1;
	const flushGap = (end: number) => {
		if (gapStart < 0) return;
		out.push(`… lines ${gapStart + 1}–${end} not sent …`);
		gapStart = -1;
	};
	lines.forEach((line, i) => {
		if (include && !include.has(i)) {
			if (gapStart < 0) gapStart = i;
			return;
		}
		flushGap(i);
		out.push(`${String(i + 1).padStart(width, '0')}: ${line}`);
	});
	flushGap(lines.length);
	return out.join('\n');
}

/**
 * Cuts a related-note excerpt to the character budget on a line boundary.
 * Returns how many lines were kept so the caller can report the real range.
 */
export function capExcerpt(lines: readonly string[], maxChars: number): { lines: string[]; truncated: boolean } {
	const kept: string[] = [];
	let used = 0;
	for (const line of lines) {
		const cost = lineCost(line);
		if (used + cost > maxChars) {
			if (kept.length === 0) kept.push(line.slice(0, Math.max(0, maxChars - 1)) + '…');
			return { lines: kept, truncated: true };
		}
		kept.push(line);
		used += cost;
	}
	return { lines: kept, truncated: false };
}
