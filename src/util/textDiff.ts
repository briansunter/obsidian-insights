import { fnv1a32 } from './hash';

/**
 * Conservative ceiling on the number of LCS matrix cells ((m+1)*(n+1)) we are
 * willing to allocate. The precise diff is O(m*n) in time and memory and can
 * freeze the editor on very large notes; inputs exceeding this budget fall
 * back to a single coarse replacement hunk instead. Chosen to comfortably
 * accommodate realistic notes while keeping the worst case snappy.
 */
export const MAX_LCS_CELLS = 4_000_000;

export interface DiffHunk {
	oldFrom: number;
	oldTo: number;
	newFrom: number;
	newTo: number;
	oldLines: string[];
	newLines: string[];
}

export function diff(prev: string, next: string): DiffHunk[] {
	// Fast path: identical inputs produce no hunks. Avoids the O(m*n) LCS
	// allocation entirely, which matters for large unchanged notes.
	if (prev === next) return [];

	const a = prev.split('\n');
	const b = next.split('\n');
	const m = a.length;
	const n = b.length;

	if (m === 0 && n === 0) return [];

	// Budget guard: bail out of the quadratic LCS when the matrix would exceed
	// MAX_LCS_CELLS. The check is overflow-safe — it compares against the
	// floor of the budget divided by one dimension rather than multiplying the
	// two (possibly huge) line counts, so it stays exact for any input size.
	const cellsPerRow = m + 1;
	if (n + 1 > Math.floor(MAX_LCS_CELLS / cellsPerRow)) {
		return coarseReplacement(a, b, m, n);
	}

	const hashesA = a.map(hashLine);
	const hashesB = b.map(hashLine);

	const lcs = buildLcs(hashesA, hashesB);
	const ops = backtrack(lcs, hashesA, hashesB, m, n);
	return groupHunks(ops, a, b);
}

interface Op {
	kind: 'eq' | 'del' | 'ins';
	oldIdx?: number;
	newIdx?: number;
}

/**
 * Fallback used when the precise O(m*n) LCS diff would exceed the cell budget.
 * Emits a single coarse replacement hunk spanning the whole old and new
 * documents. Range and empty-side semantics mirror what `groupHunks` produces:
 * a pure insertion has `oldTo = oldFrom - 1`, a pure deletion has
 * `newTo = newFrom - 1`, and a full replacement uses inclusive `1..m` / `1..n`.
 */
function coarseReplacement(a: string[], b: string[], m: number, n: number): DiffHunk[] {
	if (m === 0) {
		return [{ oldFrom: 1, oldTo: 0, newFrom: 1, newTo: n, oldLines: [], newLines: b.slice() }];
	}
	if (n === 0) {
		return [{ oldFrom: 1, oldTo: m, newFrom: 1, newTo: 0, oldLines: a.slice(), newLines: [] }];
	}
	return [{ oldFrom: 1, oldTo: m, newFrom: 1, newTo: n, oldLines: a.slice(), newLines: b.slice() }];
}

function buildLcs(a: number[], b: number[]): number[][] {
	const m = a.length;
	const n = b.length;
	const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
	for (let i = 1; i <= m; i++) {
		const row = dp[i]!;
		const prev = dp[i - 1]!;
		for (let j = 1; j <= n; j++) {
			if (a[i - 1] === b[j - 1]) row[j] = prev[j - 1]! + 1;
			else row[j] = Math.max(prev[j]!, row[j - 1]!);
		}
	}
	return dp;
}

function backtrack(dp: number[][], a: number[], b: number[], m: number, n: number): Op[] {
	const ops: Op[] = [];
	let i = m;
	let j = n;
	while (i > 0 && j > 0) {
		if (a[i - 1] === b[j - 1]) {
			ops.push({ kind: 'eq', oldIdx: i - 1, newIdx: j - 1 });
			i--;
			j--;
		} else if (dp[i - 1]![j]! >= dp[i]![j - 1]!) {
			ops.push({ kind: 'del', oldIdx: i - 1 });
			i--;
		} else {
			ops.push({ kind: 'ins', newIdx: j - 1 });
			j--;
		}
	}
	while (i > 0) {
		ops.push({ kind: 'del', oldIdx: i - 1 });
		i--;
	}
	while (j > 0) {
		ops.push({ kind: 'ins', newIdx: j - 1 });
		j--;
	}
	ops.reverse();
	return ops;
}

function groupHunks(ops: Op[], a: string[], b: string[]): DiffHunk[] {
	const hunks: DiffHunk[] = [];
	let i = 0;
	while (i < ops.length) {
		if (ops[i]?.kind === 'eq') {
			i++;
			continue;
		}
		const start = i;
		while (i < ops.length && ops[i]?.kind !== 'eq') i++;
		const end = i;

		const slice = ops.slice(start, end);
		const oldIdxs = slice.filter((o) => o.kind === 'del').map((o) => o.oldIdx as number);
		const newIdxs = slice.filter((o) => o.kind === 'ins').map((o) => o.newIdx as number);

		const oldFrom = oldIdxs.length > 0 ? Math.min(...oldIdxs) + 1 : (slice[0]?.oldIdx ?? 0) + 1;
		const oldTo = oldIdxs.length > 0 ? Math.max(...oldIdxs) + 1 : oldFrom - 1;
		const newFrom = newIdxs.length > 0 ? Math.min(...newIdxs) + 1 : (slice[0]?.newIdx ?? 0) + 1;
		const newTo = newIdxs.length > 0 ? Math.max(...newIdxs) + 1 : newFrom - 1;

		hunks.push({
			oldFrom,
			oldTo,
			newFrom,
			newTo,
			oldLines: oldIdxs.map((k) => a[k] ?? ''),
			newLines: newIdxs.map((k) => b[k] ?? ''),
		});
	}
	return hunks;
}

function hashLine(s: string): number {
	return fnv1a32(s);
}

export function formatHunksForPrompt(
	hunks: DiffHunk[],
	nextLines: string[],
	opts: { contextLines?: number; maxChars?: number } = {},
): { text: string; truncatedHunks: number } {
	const ctx = opts.contextLines ?? 3;
	const maxChars = opts.maxChars ?? 4000;
	const lines: string[] = [];
	let chars = 0;
	let truncated = 0;

	const sorted = [...hunks].sort((a, b) => a.newFrom - b.newFrom);
	for (let h = 0; h < sorted.length; h++) {
		const hunk = sorted[h]!;
		const block: string[] = [];
		const ctxStart = Math.max(1, hunk.newFrom - ctx);
		const ctxEnd = Math.min(nextLines.length, hunk.newTo + ctx);

		block.push(`@@ L${hunk.newFrom}-L${hunk.newTo} (was L${hunk.oldFrom}-L${hunk.oldTo}) @@`);

		for (let i = ctxStart; i < hunk.newFrom; i++) {
			block.push(`  ${pad(i, nextLines.length)}: ${nextLines[i - 1] ?? ''}`);
		}
		for (let i = 0; i < hunk.oldLines.length; i++) {
			block.push(`- ${pad(hunk.oldFrom + i, nextLines.length)}: ${hunk.oldLines[i]}`);
		}
		for (let i = 0; i < hunk.newLines.length; i++) {
			block.push(`+ ${pad(hunk.newFrom + i, nextLines.length)}: ${hunk.newLines[i]}`);
		}
		for (let i = hunk.newTo + 1; i <= ctxEnd; i++) {
			block.push(`  ${pad(i, nextLines.length)}: ${nextLines[i - 1] ?? ''}`);
		}

		const blockText = block.join('\n') + '\n\n';
		if (chars + blockText.length > maxChars && lines.length > 0) {
			truncated = sorted.length - h;
			break;
		}
		lines.push(blockText);
		chars += blockText.length;
	}

	if (truncated > 0) {
		lines.push(`(${truncated} more hunk${truncated === 1 ? '' : 's'} omitted to fit budget)\n`);
	}
	return { text: lines.join(''), truncatedHunks: truncated };
}

function pad(n: number, max: number): string {
	const width = String(max).length;
	return String(n).padStart(width, '0');
}

export function estimateTokens(text: string): number {
	return Math.ceil(text.length / 4);
}
