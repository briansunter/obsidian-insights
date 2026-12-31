import { driftScore } from './levenshtein';

export function clamp(n: number, min: number, max: number): number {
	if (n < min) return min;
	if (n > max) return max;
	return n;
}

/**
 * Exact multi-line anchor search on a lines array.
 * Returns the 1-indexed start line of the best match (closest to preferLine),
 * or null if not found.
 */
export function findExactInLines(
	lines: string[],
	anchor: string,
	preferLine: number,
): { from: number; to: number } | null {
	const anchorLines = anchor.split('\n');
	const first = anchorLines[0];
	if (first === undefined) return null;
	const lastStart = lines.length - anchorLines.length;
	if (lastStart < 0) return null;
	const preferred = clamp(preferLine - 1, 0, lastStart);
	const matches = (index: number) => {
		if (lines[index] !== first) return false;
		for (let k = 1; k < anchorLines.length; k++) {
			if (lines[index + k] !== anchorLines[k]) return false;
		}
		return true;
	};
	// Most anchors haven't moved. Search outwards, checking the earlier
	// line first on ties, without building and sorting an array of matches.
	for (let offset = 0; offset <= Math.max(preferred, lastStart - preferred); offset++) {
		const left = preferred - offset;
		const right = preferred + offset;
		if (left >= 0 && matches(left)) return { from: left + 1, to: left + anchorLines.length };
		if (offset > 0 && right <= lastStart && matches(right)) return { from: right + 1, to: right + anchorLines.length };
	}
	return null;
}

/**
 * Fuzzy multi-line anchor search on a lines array using drift scoring.
 * Returns the best match (closest drift+distance score) or null.
 */
export function findFuzzyInLines(
	lines: string[],
	anchor: string,
	preferLine: number,
	maxDrift: number,
): { from: number; to: number } | null {
	const anchorLines = anchor.split('\n');
	const span = anchorLines.length;
	let best: { line: number; score: number } | null = null;
	for (let i = 0; i < lines.length - span + 1; i++) {
		const candidate = lines.slice(i, i + span).join('\n');
		const drift = driftScore(anchor, candidate);
		if (drift > maxDrift) continue;
		const dist = Math.abs(i + 1 - preferLine);
		const score = drift + dist / Math.max(lines.length, 1);
		if (!best || score < best.score) best = { line: i + 1, score };
	}
	if (!best) return null;
	return { from: best.line, to: best.line + span - 1 };
}

/**
 * Trimmed-first-line fallback for reanchoring. Matches on trimmed first line of the
 * anchor, then verifies remaining lines also match (trimmed). The first line must be
 * at least minFirstLineLength chars after trimming. Returns 1-indexed candidate start
 * lines sorted by proximity to preferLine.
 */
export function findTrimmedCandidates(
	lines: string[],
	anchor: string,
	preferLine: number,
	minFirstLineLength = 12,
): number[] {
	const anchorLines = anchor.split('\n');
	const first = anchorLines[0];
	if (!first) return [];
	const trimmedFirst = first.trim();
	if (trimmedFirst.length < minFirstLineLength) return [];

	const candidates: number[] = [];
	for (let i = 0; i <= lines.length - anchorLines.length; i++) {
		if (lines[i]!.trim() !== trimmedFirst) continue;
		// Verify remaining anchor lines match (trimmed)
		let allMatch = true;
		for (let k = 1; k < anchorLines.length; k++) {
			if ((lines[i + k] ?? '').trim() !== (anchorLines[k] ?? '').trim()) {
				allMatch = false;
				break;
			}
		}
		if (allMatch) candidates.push(i + 1);
	}
	candidates.sort((a, b) => Math.abs(a - preferLine) - Math.abs(b - preferLine));
	return candidates;
}
