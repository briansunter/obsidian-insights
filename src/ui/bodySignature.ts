import type { Insight, InsightCategory } from '../types';
import { ALL_CATEGORIES } from '../types';
import type { InsightsState } from '../runner/InsightsStore';

export interface BodySignatureSettings {
	readonly apiKey?: string;
	readonly paused?: boolean;
	readonly autoRun: boolean;
	readonly maxInsights: number;
}

/**
 * Build a signature over the parts of state that determine what the sidebar
 * body renders. Thinking and footer-only updates are intentionally excluded.
 */
export function buildBodySignature(
	state: Pick<InsightsState, 'status' | 'insights' | 'notePath'> & Partial<Pick<InsightsState, 'dismissedIds' | 'notice'>>,
	filter: Record<InsightCategory, boolean>,
	settings: BodySignatureSettings,
): string {
	const statusSig =
		state.status.kind === 'error' ? `error:${state.status.message}` : state.status.kind;
	const insightSig = state.insights.map((insight) => [cardSignature(insight), !!insight.isNew, !!insight.isUpdated]);
	const filterSig = ALL_CATEGORIES.map((category) => (filter[category] ? '1' : '0')).join('');
	return JSON.stringify([statusSig, insightSig, filterSig, !!settings.apiKey?.trim(), !!state.dismissedIds?.size, settings.autoRun, !!settings.paused, settings.maxInsights, state.notePath, state.notice ?? null]);
}

export function cardSignature(i: Insight): string {
	return JSON.stringify([i.id, i.category, i.title, i.body, i.source, i.confidence, i.fix ?? null, i.fixAnchorText, i.currentAnchorText, i.anchorDriftScore, i.stale]);
}
