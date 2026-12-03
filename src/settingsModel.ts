import { ALL_CATEGORIES, type InsightCategory } from './types';

export type ProviderId = 'anthropic' | 'openai' | 'google' | 'openrouter';

export interface InsightsSettings {
	provider: ProviderId;
	apiKey: string;
	model: string;
	baseUrl?: string;

	autoRun: boolean;
	paused: boolean;
	debounceMs: number;
	minDelta: number;
	minNoteChars: number;

	maxInsights: number;
	enabledCategories: Record<InsightCategory, boolean>;
	categoryTargets: Record<InsightCategory, number>;
	defaultGuidance: string;
	showThinking: boolean;

	qmdPath: string;
	qmdEnabled: boolean;
	maxSearchFiles: number;
	maxFileSizeKb: number;

	maxTokens: number;

	incrementalEnabled: boolean;
	driftThreshold: number;
	staleFractionThreshold: number;
	maxDiffTokens: number;
	cooldownAfterFullMs: number;
}

export const DEFAULT_SETTINGS: InsightsSettings = {
	provider: 'anthropic',
	apiKey: '',
	model: 'claude-haiku-4-5-20251001',
	baseUrl: '',

	autoRun: false,
	paused: false,
	debounceMs: 10000,
	minDelta: 120,
	minNoteChars: 40,

	maxInsights: 6,
	enabledCategories: Object.fromEntries(
		ALL_CATEGORIES.map((c) => [c, true]),
	) as Record<InsightCategory, boolean>,
	categoryTargets: {
		improvement: 2,
		'next-idea': 1,
		connection: 1,
		'counter-argument': 1,
		reference: 1,
		custom: 0,
	},
	defaultGuidance: '',
	showThinking: false,

	qmdPath: 'qmd',
	qmdEnabled: false,
	maxSearchFiles: 1000,
	maxFileSizeKb: 500,

	maxTokens: 1500,

	incrementalEnabled: true,
	driftThreshold: 0.4,
	staleFractionThreshold: 0.5,
	maxDiffTokens: 800,
	cooldownAfterFullMs: 30000,
};

export const PROVIDER_DEFAULT_MODELS: Record<ProviderId, string> = {
	anthropic: 'claude-haiku-4-5-20251001',
	openai: 'gpt-4o-mini',
	google: 'gemini-2.0-flash',
	openrouter: 'anthropic/claude-haiku-4.5',
};

export const PROVIDER_DEFAULT_BASE_URLS: Record<ProviderId, string> = {
	anthropic: 'https://api.anthropic.com/v1',
	openai: 'https://api.openai.com/v1',
	google: 'https://generativelanguage.googleapis.com/v1beta',
	openrouter: 'https://openrouter.ai/api/v1',
};

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isInt(v: unknown): v is number {
	return typeof v === 'number' && Number.isInteger(v);
}

function bool(v: unknown, fallback: boolean): boolean {
	return typeof v === 'boolean' ? v : fallback;
}

function intInRange(v: unknown, min: number, max: number, fallback: number): number {
	return isInt(v) && v >= min && v <= max ? v : fallback;
}

function intAtLeast(v: unknown, min: number, fallback: number): number {
	return isInt(v) && v >= min ? v : fallback;
}

function intAbove(v: unknown, min: number, fallback: number): number {
	return isInt(v) && v > min ? v : fallback;
}

function fraction(v: unknown, fallback: number): number {
	return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : fallback;
}

function isProviderId(v: unknown): v is ProviderId {
	return (
		v === 'anthropic' ||
		v === 'openai' ||
		v === 'google' ||
		v === 'openrouter'
	);
}

/**
 * Normalize untrusted persisted plugin data into a valid InsightsSettings.
 *
 * loadData() returns whatever lives in data.json, which a user (or an older
 * plugin version) may have hand-edited into a shape that no longer matches the
 * interface — unknown provider, blank model, non-boolean toggles, negative or
 * non-finite limits, out-of-range thresholds, or stray category keys. This is
 * the single boundary that guarantees every field is present with a sane type
 * and in-range value, falling back to DEFAULT_SETTINGS for anything missing or
 * malformed.
 *
 * It rebuilds fresh nested maps for exactly ALL_CATEGORIES (ignoring extra
 * keys) and never mutates the raw input or DEFAULT_SETTINGS. Category targets
 * do not control enabled state here — that cross-link exists only in the
 * settings UI's onChange, matching the prior loadSettings behavior.
 */
export function normalizeSettings(raw: unknown): InsightsSettings {
	const r = isRecord(raw) ? raw : {};

	const provider: ProviderId = isProviderId(r.provider)
		? r.provider
		: DEFAULT_SETTINGS.provider;

	const apiKey = typeof r.apiKey === 'string' ? r.apiKey : DEFAULT_SETTINGS.apiKey;
	const defaultGuidance =
		typeof r.defaultGuidance === 'string' ? r.defaultGuidance : DEFAULT_SETTINGS.defaultGuidance;

	const trimmedModel = typeof r.model === 'string' ? r.model.trim() : '';
	const model = trimmedModel.length > 0 ? trimmedModel : PROVIDER_DEFAULT_MODELS[provider];

	const baseUrl = typeof r.baseUrl === 'string' ? r.baseUrl.trim() : DEFAULT_SETTINGS.baseUrl;

	const trimmedQmd = typeof r.qmdPath === 'string' ? r.qmdPath.trim() : '';
	const qmdPath = trimmedQmd.length > 0 ? trimmedQmd : DEFAULT_SETTINGS.qmdPath;

	const rawEnabled = isRecord(r.enabledCategories) ? r.enabledCategories : {};
	const rawTargets = isRecord(r.categoryTargets) ? r.categoryTargets : {};

	const enabledCategories = Object.fromEntries(
		ALL_CATEGORIES.map((c) => [c, bool(rawEnabled[c], DEFAULT_SETTINGS.enabledCategories[c])]),
	) as Record<InsightCategory, boolean>;

	const categoryTargets = Object.fromEntries(
		ALL_CATEGORIES.map((c) => [c, intInRange(rawTargets[c], 0, 5, DEFAULT_SETTINGS.categoryTargets[c])]),
	) as Record<InsightCategory, number>;

	return {
		provider,
		apiKey,
		model,
		baseUrl,
		autoRun: bool(r.autoRun, DEFAULT_SETTINGS.autoRun),
		paused: bool(r.paused, DEFAULT_SETTINGS.paused),
		debounceMs: intInRange(r.debounceMs, 250, 60000, DEFAULT_SETTINGS.debounceMs),
		minDelta: intAtLeast(r.minDelta, 0, DEFAULT_SETTINGS.minDelta),
		minNoteChars: intAtLeast(r.minNoteChars, 0, DEFAULT_SETTINGS.minNoteChars),
		maxInsights: intInRange(r.maxInsights, 1, 12, DEFAULT_SETTINGS.maxInsights),
		enabledCategories,
		categoryTargets,
		defaultGuidance,
		showThinking: bool(r.showThinking, DEFAULT_SETTINGS.showThinking),
		qmdPath,
		qmdEnabled: bool(r.qmdEnabled, DEFAULT_SETTINGS.qmdEnabled),
		maxSearchFiles: intAbove(r.maxSearchFiles, 0, DEFAULT_SETTINGS.maxSearchFiles),
		maxFileSizeKb: intAbove(r.maxFileSizeKb, 0, DEFAULT_SETTINGS.maxFileSizeKb),
		maxTokens: intAbove(r.maxTokens, 0, DEFAULT_SETTINGS.maxTokens),
		incrementalEnabled: bool(r.incrementalEnabled, DEFAULT_SETTINGS.incrementalEnabled),
		driftThreshold: fraction(r.driftThreshold, DEFAULT_SETTINGS.driftThreshold),
		staleFractionThreshold: fraction(r.staleFractionThreshold, DEFAULT_SETTINGS.staleFractionThreshold),
		maxDiffTokens: intAtLeast(r.maxDiffTokens, 100, DEFAULT_SETTINGS.maxDiffTokens),
		cooldownAfterFullMs: intAtLeast(r.cooldownAfterFullMs, 0, DEFAULT_SETTINGS.cooldownAfterFullMs),
	};
}
