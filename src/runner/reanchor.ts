import type { Insight } from '../types';
import { driftScore } from '../util/levenshtein';

export interface ReanchorResult {
	insights: Insight[];
	staleIds: Set<string>;
	driftedIds: Set<string>;
	resolvedCount: number;
}

export function reanchor(
	insights: Insight[],
	newText: string,
	opts: { driftThreshold: number },
): ReanchorResult {
	const lines = newText.split('\n');
	const staleIds = new Set<string>();
	const driftedIds = new Set<string>();
	let resolved = 0;

	const out: Insight[] = insights.map((insight) => {
		if (insight.source.kind !== 'current-note') {
			return insight;
		}

		const anchor = insight.currentAnchorText;
		if (!anchor || anchor.trim().length === 0) {
			return { ...insight, stale: false };
		}

		const span = insight.source.to - insight.source.from + 1;
		const candidates = findCandidateStarts(lines, anchor);

		if (candidates.length === 0) {
			staleIds.add(insight.id);
			return { ...insight, stale: true };
		}

		const originalStart = insight.source.from;
		candidates.sort((a, b) => Math.abs(a - originalStart) - Math.abs(b - originalStart));
		const newFrom = candidates[0]!;
		const anchorLineCount = anchor.split('\n').length;
		const newTo = Math.min(lines.length, newFrom + Math.max(span, anchorLineCount) - 1);

		const currentSlice = lines.slice(newFrom - 1, newTo).join('\n');
		const drift = driftScore(insight.originalAnchorText, currentSlice);
		if (drift > opts.driftThreshold) driftedIds.add(insight.id);

		resolved++;
		return {
			...insight,
			source: { kind: 'current-note', from: newFrom, to: newTo },
			currentAnchorText: currentSlice,
			anchorDriftScore: drift,
			stale: false,
			lastTouchedAt: Date.now(),
		};
	});

	return { insights: out, staleIds, driftedIds, resolvedCount: resolved };
}

function findCandidateStarts(lines: string[], anchor: string): number[] {
	const anchorLines = anchor.split('\n');
	const first = anchorLines[0];
	if (first === undefined) return [];

	const candidates: number[] = [];
	for (let i = 0; i < lines.length; i++) {
		if (lines[i] !== first) continue;
		let allMatch = true;
		for (let k = 1; k < anchorLines.length; k++) {
			if (lines[i + k] !== anchorLines[k]) {
				allMatch = false;
				break;
			}
		}
		if (allMatch) candidates.push(i + 1);
	}

	if (candidates.length > 0) return candidates;

	const trimmedAnchor = first.trim();
	if (trimmedAnchor.length < 12) return [];
	for (let i = 0; i < lines.length; i++) {
		if ((lines[i] ?? '').trim() === trimmedAnchor) candidates.push(i + 1);
	}
	return candidates;
}
