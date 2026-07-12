import type { InsightsSettings } from '../settings';
import type { RunMode } from '../types';
import { diff, estimateTokens, formatHunksForPrompt } from '../util/textDiff';
import type { ReanchorResult } from './reanchor';
import type { RunSnapshot } from './runnerTypes';
import { hunksCoveredByRanges } from './runnerPredicates';

export interface RunModeOptions {
	text: string;
	snapshot: RunSnapshot | null;
	reanchored: ReanchorResult | null;
	settings: InsightsSettings;
	force: boolean;
}

export interface RunModeDecision {
	mode: RunMode;
	reason: string;
}

export function decideRunMode(opts: RunModeOptions): RunModeDecision {
	const { text, snapshot, reanchored, settings, force } = opts;

	if (force) return { mode: 'full', reason: 'manual regenerate' };
	if (!snapshot || !reanchored) return { mode: 'full', reason: 'first run for this note' };
	if (!settings.incrementalEnabled) return { mode: 'full', reason: 'incremental disabled in settings' };

	const totalCurrent = reanchored.insights.filter((i) => i.source.kind === 'current-note').length;
	const staleFraction = totalCurrent > 0 ? reanchored.staleIds.size / totalCurrent : 0;

	if (staleFraction > settings.staleFractionThreshold) {
		return { mode: 'full', reason: `stale fraction ${staleFraction.toFixed(2)} exceeds threshold` };
	}

	const hunks = diff(snapshot.text, text);
	if (hunks.length === 0 && reanchored.driftedIds.size === 0 && reanchored.staleIds.size === 0) {
		return { mode: 'reanchor-only', reason: 'no changes since last run' };
	}

	const coveredRanges = reanchored.insights
		.filter((i) => !i.stale && i.source.kind === 'current-note')
		.map((i) => ({ from: i.source.from, to: i.source.to }));
	const allCovered = hunksCoveredByRanges(hunks, coveredRanges);

	if (allCovered && reanchored.staleIds.size === 0 && reanchored.driftedIds.size === 0) {
		return { mode: 'reanchor-only', reason: 'all changes within existing anchors' };
	}

	const nextLines = text.split('\n');
	const formatted = formatHunksForPrompt(hunks, nextLines, {
		contextLines: 3,
		maxChars: settings.maxDiffTokens * 4,
	});
	const diffTokens = estimateTokens(formatted.text);
	if (diffTokens > settings.maxDiffTokens) {
		return { mode: 'full', reason: `diff too large (~${diffTokens} tokens > ${settings.maxDiffTokens})` };
	}

	return {
		mode: 'revise',
		reason: `${reanchored.staleIds.size} stale, ${reanchored.driftedIds.size} drifted, ${hunks.length} hunks`,
	};
}
