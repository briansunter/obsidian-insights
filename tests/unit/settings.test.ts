import { describe, it, expect } from 'vitest';
import { normalizeSettings, DEFAULT_SETTINGS, type ProviderId } from '../../src/settings';
import { ALL_CATEGORIES, type InsightCategory } from '../../src/types';

/**
 * Coverage for the settings normalization boundary.
 *
 * loadData() hands back whatever is in data.json, which may be hand-edited or
 * produced by an older plugin version. normalizeSettings is the single guard
 * that turns that untrusted blob into a valid InsightsSettings: every field
 * present, every value in range, nested maps rebuilt for exactly ALL_CATEGORIES.
 * These cases pin each branch independently of the plugin lifecycle.
 */
describe('normalizeSettings', () => {
	describe('non-object / nullish input -> full defaults', () => {
		it.each([null, undefined, 'not-an-object', 42, true])('returns defaults for %p', (input) => {
			expect(normalizeSettings(input)).toEqual(DEFAULT_SETTINGS);
		});

		it('returns defaults for an array (not a record)', () => {
			expect(normalizeSettings([{ provider: 'openai' }])).toEqual(DEFAULT_SETTINGS);
		});
	});

	describe('valid overrides are preserved in meaning', () => {
		it('preserves a fully-valid override object', () => {
			const enabledCategories = {
				...Object.fromEntries(ALL_CATEGORIES.map((c) => [c, true])),
				improvement: false,
			} as Record<InsightCategory, boolean>;
			const categoryTargets = {
				...DEFAULT_SETTINGS.categoryTargets,
				improvement: 5,
				'next-idea': 0,
			};
			const raw = {
				...DEFAULT_SETTINGS,
				provider: 'openai',
				apiKey: 'sk-live',
				model: 'gpt-4o',
				baseUrl: 'https://proxy.example.com/v1',
				autoRun: false,
				paused: true,
				debounceMs: 5000,
				minDelta: 50,
				minNoteChars: 10,
				maxInsights: 9,
				defaultGuidance: 'be concise',
				showThinking: true,
				qmdPath: '/usr/local/bin/qmd',
				qmdEnabled: false,
				maxSearchFiles: 250,
				maxFileSizeKb: 123,
				maxTokens: 4096,
				incrementalEnabled: false,
				driftThreshold: 0.25,
				staleFractionThreshold: 0.75,
				maxDiffTokens: 1500,
				cooldownAfterFullMs: 120000,
				enabledCategories,
				categoryTargets,
			};
			expect(normalizeSettings(raw)).toEqual(raw);
		});

		it('normalizing DEFAULT_SETTINGS yields the same meaning', () => {
			expect(normalizeSettings(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS);
		});
	});

	describe('provider', () => {
		it('falls back to anthropic for an unknown provider', () => {
			expect(normalizeSettings({ provider: 'bedrock' }).provider).toBe('anthropic');
		});

		it('falls back to default for a non-string provider', () => {
			expect(normalizeSettings({ provider: 5 }).provider).toBe('anthropic');
			expect(normalizeSettings({ provider: null }).provider).toBe('anthropic');
		});

		it('accepts every valid provider id', () => {
			const providers: ProviderId[] = ['anthropic', 'openai', 'google', 'openrouter'];
			for (const provider of providers) {
				expect(normalizeSettings({ provider }).provider).toBe(provider);
			}
		});
	});

	describe('provider default-model fallback', () => {
		it('uses the provider default when model is blank', () => {
			expect(normalizeSettings({ provider: 'openai', model: '' }).model).toBe('gpt-4o-mini');
			expect(normalizeSettings({ provider: 'google', model: '   ' }).model).toBe('gemini-2.0-flash');
			expect(normalizeSettings({ provider: 'openrouter', model: '\t\n' }).model).toBe(
				'anthropic/claude-haiku-4.5',
			);
		});

		it('uses the provider default when model is missing entirely', () => {
			expect(normalizeSettings({ provider: 'openai' }).model).toBe('gpt-4o-mini');
			expect(normalizeSettings({ provider: 'google' }).model).toBe('gemini-2.0-flash');
		});

		it('falls back to the resolved provider default when both provider and model are invalid', () => {
			// provider invalid -> anthropic; model invalid (non-string) -> anthropic default model
			expect(normalizeSettings({ provider: 'bedrock', model: null }).model).toBe(
				'claude-haiku-4-5-20251001',
			);
		});

		it('preserves a nonblank model (trimmed)', () => {
			expect(normalizeSettings({ provider: 'openai', model: '  gpt-4o  ' }).model).toBe('gpt-4o');
			expect(normalizeSettings({ provider: 'openai', model: 'custom-model' }).model).toBe('custom-model');
		});
	});

	describe('string fields', () => {
		it('apiKey must be a string and is preserved verbatim (not trimmed)', () => {
			expect(normalizeSettings({ apiKey: '  sk-secret  ' }).apiKey).toBe('  sk-secret  ');
			expect(normalizeSettings({ apiKey: 123 }).apiKey).toBe('');
			expect(normalizeSettings({ apiKey: null }).apiKey).toBe('');
		});

		it('defaultGuidance is preserved verbatim (not trimmed)', () => {
			expect(normalizeSettings({ defaultGuidance: '  keep me  \n' }).defaultGuidance).toBe('  keep me  \n');
			expect(normalizeSettings({ defaultGuidance: 7 }).defaultGuidance).toBe('');
		});

		it('baseUrl is trimmed when a string, else default', () => {
			expect(normalizeSettings({ baseUrl: '  https://proxy/v1  ' }).baseUrl).toBe('https://proxy/v1');
			expect(normalizeSettings({ baseUrl: '' }).baseUrl).toBe('');
			expect(normalizeSettings({ baseUrl: 99 }).baseUrl).toBe('');
		});

		it('qmdPath is trimmed and falls back to default when blank', () => {
			expect(normalizeSettings({ qmdPath: '' }).qmdPath).toBe('qmd');
			expect(normalizeSettings({ qmdPath: '   ' }).qmdPath).toBe('qmd');
			expect(normalizeSettings({ qmdPath: '  /opt/qmd  ' }).qmdPath).toBe('/opt/qmd');
			expect(normalizeSettings({ qmdPath: false }).qmdPath).toBe('qmd');
		});
	});

	describe('booleans fall back to default when not actual booleans', () => {
		it('autoRun', () => {
			expect(normalizeSettings({ autoRun: 'true' }).autoRun).toBe(false);
			expect(normalizeSettings({ autoRun: 1 }).autoRun).toBe(false);
		});

		it('paused does not coerce truthy strings to true', () => {
			// 'false' is a truthy string but not a boolean -> default (false)
			expect(normalizeSettings({ paused: 'false' }).paused).toBe(false);
			expect(normalizeSettings({ paused: 1 }).paused).toBe(false);
			expect(normalizeSettings({ paused: true }).paused).toBe(true);
		});

		it('showThinking', () => {
			expect(normalizeSettings({ showThinking: 'yes' }).showThinking).toBe(false);
			expect(normalizeSettings({ showThinking: true }).showThinking).toBe(true);
		});

		it('qmdEnabled', () => {
			expect(normalizeSettings({ qmdEnabled: 1 }).qmdEnabled).toBe(false);
			expect(normalizeSettings({ qmdEnabled: false }).qmdEnabled).toBe(false);
		});

		it('incrementalEnabled', () => {
			expect(normalizeSettings({ incrementalEnabled: 'on' }).incrementalEnabled).toBe(true);
			expect(normalizeSettings({ incrementalEnabled: false }).incrementalEnabled).toBe(false);
		});
	});

	describe('numeric bounds', () => {
		describe('debounceMs (250..60000 integer)', () => {
			it('accepts boundaries', () => {
				expect(normalizeSettings({ debounceMs: 250 }).debounceMs).toBe(250);
				expect(normalizeSettings({ debounceMs: 60000 }).debounceMs).toBe(60000);
			});
			it('rejects below/above range', () => {
				expect(normalizeSettings({ debounceMs: 249 }).debounceMs).toBe(DEFAULT_SETTINGS.debounceMs);
				expect(normalizeSettings({ debounceMs: 60001 }).debounceMs).toBe(DEFAULT_SETTINGS.debounceMs);
			});
			it('rejects non-integer', () => {
				expect(normalizeSettings({ debounceMs: 10000.5 }).debounceMs).toBe(DEFAULT_SETTINGS.debounceMs);
			});
			it('rejects string values (falls back, does not parse)', () => {
				expect(normalizeSettings({ debounceMs: '5000' }).debounceMs).toBe(DEFAULT_SETTINGS.debounceMs);
			});
		});

		describe('maxInsights (1..12 integer)', () => {
			it('accepts boundaries', () => {
				expect(normalizeSettings({ maxInsights: 1 }).maxInsights).toBe(1);
				expect(normalizeSettings({ maxInsights: 12 }).maxInsights).toBe(12);
			});
			it('rejects out of range', () => {
				expect(normalizeSettings({ maxInsights: 0 }).maxInsights).toBe(DEFAULT_SETTINGS.maxInsights);
				expect(normalizeSettings({ maxInsights: 13 }).maxInsights).toBe(DEFAULT_SETTINGS.maxInsights);
			});
		});

		describe('>= 0 integer fields (minDelta, minNoteChars, cooldownAfterFullMs)', () => {
			it('accepts 0', () => {
				expect(normalizeSettings({ minDelta: 0 }).minDelta).toBe(0);
				expect(normalizeSettings({ minNoteChars: 0 }).minNoteChars).toBe(0);
				expect(normalizeSettings({ cooldownAfterFullMs: 0 }).cooldownAfterFullMs).toBe(0);
			});
			it('rejects negative', () => {
				expect(normalizeSettings({ minDelta: -1 }).minDelta).toBe(DEFAULT_SETTINGS.minDelta);
				expect(normalizeSettings({ minNoteChars: -5 }).minNoteChars).toBe(DEFAULT_SETTINGS.minNoteChars);
				expect(normalizeSettings({ cooldownAfterFullMs: -1 }).cooldownAfterFullMs).toBe(
					DEFAULT_SETTINGS.cooldownAfterFullMs,
				);
			});
		});

		describe('maxDiffTokens (>= 100 integer)', () => {
			it('accepts boundary', () => {
				expect(normalizeSettings({ maxDiffTokens: 100 }).maxDiffTokens).toBe(100);
			});
			it('rejects below 100', () => {
				expect(normalizeSettings({ maxDiffTokens: 99 }).maxDiffTokens).toBe(DEFAULT_SETTINGS.maxDiffTokens);
			});
		});

		describe('> 0 integer fields (maxSearchFiles, maxFileSizeKb, maxTokens)', () => {
			it('accepts 1', () => {
				expect(normalizeSettings({ maxSearchFiles: 1 }).maxSearchFiles).toBe(1);
				expect(normalizeSettings({ maxFileSizeKb: 1 }).maxFileSizeKb).toBe(1);
				expect(normalizeSettings({ maxTokens: 1 }).maxTokens).toBe(1);
			});
			it('rejects 0 and negative', () => {
				expect(normalizeSettings({ maxSearchFiles: 0 }).maxSearchFiles).toBe(DEFAULT_SETTINGS.maxSearchFiles);
				expect(normalizeSettings({ maxFileSizeKb: 0 }).maxFileSizeKb).toBe(DEFAULT_SETTINGS.maxFileSizeKb);
				expect(normalizeSettings({ maxTokens: -3 }).maxTokens).toBe(DEFAULT_SETTINGS.maxTokens);
			});
		});

		describe('fraction fields (driftThreshold, staleFractionThreshold; 0..1 finite)', () => {
			it('accepts 0, 1, and midpoints', () => {
				expect(normalizeSettings({ driftThreshold: 0 }).driftThreshold).toBe(0);
				expect(normalizeSettings({ driftThreshold: 1 }).driftThreshold).toBe(1);
				expect(normalizeSettings({ driftThreshold: 0.4 }).driftThreshold).toBe(0.4);
				expect(normalizeSettings({ staleFractionThreshold: 0.5 }).staleFractionThreshold).toBe(0.5);
			});
			it('rejects below 0 and above 1', () => {
				expect(normalizeSettings({ driftThreshold: -0.1 }).driftThreshold).toBe(
					DEFAULT_SETTINGS.driftThreshold,
				);
				expect(normalizeSettings({ driftThreshold: 1.1 }).driftThreshold).toBe(
					DEFAULT_SETTINGS.driftThreshold,
				);
			});
			it('accepts non-integer finite values (not required to be integer)', () => {
				expect(normalizeSettings({ driftThreshold: 0.333 }).driftThreshold).toBe(0.333);
			});
		});
	});

	describe('NaN and Infinity fall back to default', () => {
		it('debounceMs', () => {
			expect(normalizeSettings({ debounceMs: NaN }).debounceMs).toBe(DEFAULT_SETTINGS.debounceMs);
			expect(normalizeSettings({ debounceMs: Infinity }).debounceMs).toBe(DEFAULT_SETTINGS.debounceMs);
			expect(normalizeSettings({ debounceMs: -Infinity }).debounceMs).toBe(DEFAULT_SETTINGS.debounceMs);
		});
		it('fraction fields', () => {
			expect(normalizeSettings({ driftThreshold: NaN }).driftThreshold).toBe(DEFAULT_SETTINGS.driftThreshold);
			expect(normalizeSettings({ driftThreshold: Infinity }).driftThreshold).toBe(
				DEFAULT_SETTINGS.driftThreshold,
			);
			expect(normalizeSettings({ staleFractionThreshold: NaN }).staleFractionThreshold).toBe(
				DEFAULT_SETTINGS.staleFractionThreshold,
			);
		});
		it('integer fields', () => {
			expect(normalizeSettings({ maxInsights: NaN }).maxInsights).toBe(DEFAULT_SETTINGS.maxInsights);
			expect(normalizeSettings({ maxTokens: Infinity }).maxTokens).toBe(DEFAULT_SETTINGS.maxTokens);
			expect(normalizeSettings({ minDelta: NaN }).minDelta).toBe(DEFAULT_SETTINGS.minDelta);
		});
	});

	describe('nested category maps', () => {
		it('rebuilds enabledCategories for exactly ALL_CATEGORIES, ignoring extras', () => {
			const got = normalizeSettings({
				enabledCategories: { improvement: false, 'next-idea': true, bogus: true },
			});
			expect(Object.keys(got.enabledCategories).sort()).toEqual([...ALL_CATEGORIES].sort());
			expect(got.enabledCategories.improvement).toBe(false);
			expect(got.enabledCategories['next-idea']).toBe(true);
			expect(got.enabledCategories.connection).toBe(true); // default
			expect(got.enabledCategories).not.toHaveProperty('bogus');
		});

		it('rebuilds categoryTargets for exactly ALL_CATEGORIES, ignoring extras', () => {
			const got = normalizeSettings({
				categoryTargets: { improvement: 5, 'next-idea': 0, bogus: 9 },
			});
			expect(Object.keys(got.categoryTargets).sort()).toEqual([...ALL_CATEGORIES].sort());
			expect(got.categoryTargets.improvement).toBe(5);
			expect(got.categoryTargets['next-idea']).toBe(0);
			expect(got.categoryTargets.connection).toBe(DEFAULT_SETTINGS.categoryTargets.connection);
			expect(got.categoryTargets).not.toHaveProperty('bogus');
		});

		it('coerces invalid enabledCategories values to the default boolean', () => {
			const got = normalizeSettings({ enabledCategories: { improvement: 'yes', connection: 1 } });
			expect(got.enabledCategories.improvement).toBe(DEFAULT_SETTINGS.enabledCategories.improvement);
			expect(got.enabledCategories.connection).toBe(DEFAULT_SETTINGS.enabledCategories.connection);
		});

		it('clamps invalid categoryTargets values to the default', () => {
			const got = normalizeSettings({
				categoryTargets: { improvement: 6, 'next-idea': -1, connection: 3.5 },
			});
			expect(got.categoryTargets.improvement).toBe(DEFAULT_SETTINGS.categoryTargets.improvement);
			expect(got.categoryTargets['next-idea']).toBe(DEFAULT_SETTINGS.categoryTargets['next-idea']);
			expect(got.categoryTargets.connection).toBe(DEFAULT_SETTINGS.categoryTargets.connection);
		});

		it('does not let categoryTargets control enabledCategories during load', () => {
			// A target of 0 must NOT disable an explicitly-enabled category here;
			// that cross-link only exists in the settings UI onChange.
			const got = normalizeSettings({
				enabledCategories: { improvement: true },
				categoryTargets: { improvement: 0 },
			});
			expect(got.enabledCategories.improvement).toBe(true);
			expect(got.categoryTargets.improvement).toBe(0);
		});

		it('treats non-object category maps as empty (all defaults)', () => {
			const got = normalizeSettings({ enabledCategories: 'nope', categoryTargets: 42 });
			for (const c of ALL_CATEGORIES) {
				expect(got.enabledCategories[c]).toBe(DEFAULT_SETTINGS.enabledCategories[c]);
				expect(got.categoryTargets[c]).toBe(DEFAULT_SETTINGS.categoryTargets[c]);
			}
		});
	});

	describe('immutability', () => {
		it('does not mutate the raw input', () => {
			const raw = {
				provider: 'openai',
				model: 'gpt-4o',
				debounceMs: 5000,
				enabledCategories: { improvement: false, bogus: true },
				categoryTargets: { improvement: 5, bogus: 9 },
			};
			const snapshot = JSON.parse(JSON.stringify(raw)) as typeof raw;
			normalizeSettings(raw);
			expect(raw).toEqual(snapshot);
		});

		it('does not mutate DEFAULT_SETTINGS nested maps', () => {
			const beforeEnabled = { ...DEFAULT_SETTINGS.enabledCategories };
			const beforeTargets = { ...DEFAULT_SETTINGS.categoryTargets };
			normalizeSettings({
				enabledCategories: { improvement: false },
				categoryTargets: { improvement: 5 },
			});
			expect(DEFAULT_SETTINGS.enabledCategories).toEqual(beforeEnabled);
			expect(DEFAULT_SETTINGS.categoryTargets).toEqual(beforeTargets);
			expect(DEFAULT_SETTINGS.enabledCategories.improvement).toBe(true);
			expect(DEFAULT_SETTINGS.categoryTargets.improvement).toBe(2);
		});

		it('returns fresh nested maps not shared with DEFAULT_SETTINGS or each other', () => {
			const a = normalizeSettings({});
			const b = normalizeSettings({});
			expect(a.enabledCategories).not.toBe(DEFAULT_SETTINGS.enabledCategories);
			expect(a.categoryTargets).not.toBe(DEFAULT_SETTINGS.categoryTargets);
			expect(a.enabledCategories).not.toBe(b.enabledCategories);
			expect(a.categoryTargets).not.toBe(b.categoryTargets);
			// Mutating a returned map must not leak into defaults or future results.
			a.enabledCategories.improvement = false;
			a.categoryTargets.improvement = 9;
			expect(DEFAULT_SETTINGS.enabledCategories.improvement).toBe(true);
			expect(normalizeSettings({}).enabledCategories.improvement).toBe(true);
		});
	});
});
