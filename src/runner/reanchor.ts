import type { Insight } from '../types';
import { driftScore } from '../util/levenshtein';
import { findExactInLines, findTrimmedCandidates } from '../util/anchors';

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
		const originalStart = insight.source.from;

		const exact = findExactInLines(lines, anchor, originalStart);
		let newFrom: number;
		if (exact) {
			newFrom = exact.from;
		} else {
			const trimmed = findTrimmedCandidates(lines, anchor, originalStart);
			if (trimmed.length === 0) {
				staleIds.add(insight.id);
				return { ...insight, stale: true };
			}
			newFrom = trimmed[0]!;
		}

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
