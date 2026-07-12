import type { InsightCategory } from '../types';
import { ALL_CATEGORIES } from '../types';
import type { InsightsState } from '../runner/InsightsStore';

export interface BodySignatureSettings {
	readonly autoRun: boolean;
	readonly maxInsights: number;
}

/**
 * Build a signature over the parts of state that determine what the sidebar
 * body renders. Thinking and footer-only updates are intentionally excluded.
 */
export function buildBodySignature(
	state: Pick<InsightsState, 'status' | 'insights' | 'notePath'>,
	filter: Record<InsightCategory, boolean>,
	settings: BodySignatureSettings,
): string {
	const statusSig =
		state.status.kind === 'error' ? `error:${state.status.message}` : state.status.kind;
	const insightSig = state.insights
		.map((insight) =>
			JSON.stringify({
				id: insight.id,
				category: insight.category,
				title: insight.title,
				body: insight.body,
				source: insight.source,
				confidence: insight.confidence,
				fix: insight.fix ?? null,
				currentAnchorText: insight.currentAnchorText,
				anchorDriftScore: insight.anchorDriftScore,
				stale: insight.stale,
				isNew: insight.isNew ?? false,
				isUpdated: insight.isUpdated ?? false,
			}),
		)
		.join('|');
	const filterSig = ALL_CATEGORIES.map((category) => (filter[category] ? '1' : '0')).join('');
	const autoRunSig = settings.autoRun ? '1' : '0';
	const maxInsightsSig = String(settings.maxInsights);
	const notePathSig = state.notePath ?? '';
	return `${statusSig}|${insightSig}|${filterSig}|${autoRunSig}|${maxInsightsSig}|${notePathSig}`;
}
