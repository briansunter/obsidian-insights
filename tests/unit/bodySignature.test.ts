import { describe, it, expect } from 'vitest';
import { buildBodySignature } from '../../src/ui/InsightsView';
import { ALL_CATEGORIES, type Insight, type InsightCategory, type RunStatus } from '../../src/types';
import type { InsightsState } from '../../src/runner/InsightsStore';

function makeInsight(overrides: Partial<Insight> = {}): Insight {
	return {
		id: 'insight-1',
		category: 'improvement',
		title: 'Title',
		body: 'Body',
		source: { kind: 'current-note', from: 1, to: 3 },
		confidence: 0.8,
		originalAnchorText: 'anchor',
		currentAnchorText: 'anchor',
		anchorDriftScore: 0,
		stale: false,
		createdAt: 1,
		lastTouchedAt: 1,
		...overrides,
	};
}

const ALL_ON = Object.fromEntries(
	ALL_CATEGORIES.map((c) => [c, true]),
) as Record<InsightCategory, boolean>;

const SETTINGS = { autoRun: true, maxInsights: 6 };

/**
 * Build a full InsightsState so tests can vary footer-only / thinking fields
 * and prove they don't reach the signature. Only `status`, `insights`, and
 * `notePath` are actually read by buildBodySignature.
 */
function makeState(overrides: Partial<InsightsState> = {}): InsightsState {
	return {
		status: { kind: 'idle' },
		insights: [],
		dismissedIds: new Set<string>(),
		notePath: null,
		lastRunAt: null,
		lastLatencyMs: null,
		lastMode: null,
		searchBackend: null,
		model: null,
		thinking: [],
		notice: null,
		...overrides,
	};
}

function status(kind: RunStatus): RunStatus {
	return kind;
}

describe('buildBodySignature', () => {
	it('is stable for identical inputs', () => {
		const state = makeState({ insights: [makeInsight()] });
		expect(buildBodySignature(state, ALL_ON, SETTINGS)).toBe(
			buildBodySignature(state, ALL_ON, SETTINGS),
		);
	});

	describe('changes when a rendered insight field changes', () => {
		const base = makeState({ insights: [makeInsight()] });
		const baseSig = () => buildBodySignature(base, ALL_ON, SETTINGS);

		it('confidence', () => {
			expect(baseSig()).not.toBe(
				buildBodySignature(makeState({ insights: [makeInsight({ confidence: 0.5 })] }), ALL_ON, SETTINGS),
			);
		});

		it('anchorDriftScore', () => {
			expect(baseSig()).not.toBe(
				buildBodySignature(
					makeState({ insights: [makeInsight({ anchorDriftScore: 0.4 })] }),
					ALL_ON,
					SETTINGS,
				),
			);
		});

		it('currentAnchorText', () => {
			expect(baseSig()).not.toBe(
				buildBodySignature(
					makeState({ insights: [makeInsight({ currentAnchorText: 'new anchor text' })] }),
					ALL_ON,
					SETTINGS,
				),
			);
		});

		it('source range (from/to)', () => {
			expect(baseSig()).not.toBe(
				buildBodySignature(
					makeState({ insights: [makeInsight({ source: { kind: 'current-note', from: 5, to: 9 } })] }),
					ALL_ON,
					SETTINGS,
				),
			);
		});

		it('source kind and path (current-note -> vault-note)', () => {
			expect(baseSig()).not.toBe(
				buildBodySignature(
					makeState({
						insights: [
							makeInsight({ source: { kind: 'vault-note', path: 'notes/other.md', from: 1, to: 3 } }),
						],
					}),
					ALL_ON,
					SETTINGS,
				),
			);
		});

		it('vault-note source path', () => {
			const vaultState = (path: string) =>
				makeState({
					insights: [makeInsight({ source: { kind: 'vault-note', path, from: 1, to: 1 } })],
				});
			expect(buildBodySignature(vaultState('a.md'), ALL_ON, SETTINGS)).not.toBe(
				buildBodySignature(vaultState('b.md'), ALL_ON, SETTINGS),
			);
		});

		it('fix added', () => {
			expect(baseSig()).not.toBe(
				buildBodySignature(
					makeState({
						insights: [
							makeInsight({ fix: { from: 1, to: 1, newText: 'fixed', description: 'Fix typo' } }),
						],
					}),
					ALL_ON,
					SETTINGS,
				),
			);
		});

		it('fix removed', () => {
			const withFix = makeState({
				insights: [makeInsight({ fix: { from: 1, to: 1, newText: 'x' } })],
			});
			expect(buildBodySignature(withFix, ALL_ON, SETTINGS)).not.toBe(
				buildBodySignature(makeState({ insights: [makeInsight({ fix: undefined })] }), ALL_ON, SETTINGS),
			);
		});

		it('fix content (newText, description, range)', () => {
			const fixState = (fix: Insight['fix']) => makeState({ insights: [makeInsight({ fix })] });
			const sig = buildBodySignature(fixState({ from: 1, to: 1, newText: 'a' }), ALL_ON, SETTINGS);
			expect(sig).not.toBe(
				buildBodySignature(fixState({ from: 1, to: 1, newText: 'b' }), ALL_ON, SETTINGS),
			);
			expect(sig).not.toBe(
				buildBodySignature(fixState({ from: 1, to: 1, newText: 'a', description: 'd' }), ALL_ON, SETTINGS),
			);
			expect(sig).not.toBe(
				buildBodySignature(fixState({ from: 2, to: 3, newText: 'a' }), ALL_ON, SETTINGS),
			);
		});

		it('category, title, body, stale, isNew, isUpdated', () => {
			const vary = (overrides: Partial<Insight>) =>
				buildBodySignature(makeState({ insights: [makeInsight(overrides)] }), ALL_ON, SETTINGS);
			expect(baseSig()).not.toBe(vary({ category: 'connection' }));
			expect(baseSig()).not.toBe(vary({ title: 'Other title' }));
			expect(baseSig()).not.toBe(vary({ body: 'Other body' }));
			expect(baseSig()).not.toBe(vary({ stale: true }));
			expect(baseSig()).not.toBe(vary({ isNew: true }));
			expect(baseSig()).not.toBe(vary({ isUpdated: true }));
		});
	});

	it('does NOT change when only originalAnchorText or timestamps differ', () => {
		const a = buildBodySignature(
			makeState({
				insights: [makeInsight({ originalAnchorText: 'orig', createdAt: 1, lastTouchedAt: 1 })],
			}),
			ALL_ON,
			SETTINGS,
		);
		const b = buildBodySignature(
			makeState({
				insights: [
					makeInsight({ originalAnchorText: 'changed', createdAt: 9999, lastTouchedAt: 9999 }),
				],
			}),
			ALL_ON,
			SETTINGS,
		);
		expect(a).toBe(b);
	});

	it('changes when the run notice changes', () => {
		const filter = Object.fromEntries(ALL_CATEGORIES.map((c) => [c, true])) as Record<InsightCategory, boolean>;
		const settings = { autoRun: true, maxInsights: 6 };
		expect(buildBodySignature(makeState({ notice: null }), filter, settings))
			.not.toBe(buildBodySignature(makeState({ notice: 'Only part of this note was sent.' }), filter, settings));
	});

	it('does NOT change when only thinking steps differ', () => {
		// Two otherwise-identical states that differ only in `thinking` must
		// produce the same signature (thinking is rendered separately).
		const before = makeState({ insights: [makeInsight()], thinking: [] });
		const after = makeState({
			insights: [makeInsight()],
			thinking: [
				{ kind: 'text', text: 'a reasoning step', at: 1 },
				{ kind: 'tool-call', tool: 'search_vault', args: { q: 'x' }, at: 2 },
			],
		});
		expect(buildBodySignature(before, ALL_ON, SETTINGS)).toBe(
			buildBodySignature(after, ALL_ON, SETTINGS),
		);
	});

	it('does NOT change when only footer fields differ (model, latency, lastMode, searchBackend, lastRunAt)', () => {
		const base = makeState({ insights: [makeInsight()] });
		const footerChanged = makeState({
			insights: [makeInsight()],
			model: 'claude-fable-5',
			lastLatencyMs: 4321,
			lastMode: 'revise',
			searchBackend: 'lexical',
			lastRunAt: 9999,
		});
		expect(buildBodySignature(base, ALL_ON, SETTINGS)).toBe(
			buildBodySignature(footerChanged, ALL_ON, SETTINGS),
		);
	});

	it('changes when the error message changes while status stays error', () => {
		const first = buildBodySignature(
			makeState({ status: status({ kind: 'error', message: 'rate limited' }) }),
			ALL_ON,
			SETTINGS,
		);
		const second = buildBodySignature(
			makeState({ status: status({ kind: 'error', message: 'bad request' }) }),
			ALL_ON,
			SETTINGS,
		);
		expect(first).not.toBe(second);
		// Sanity: same message still produces a stable signature.
		expect(first).toBe(
			buildBodySignature(
				makeState({ status: status({ kind: 'error', message: 'rate limited' }) }),
				ALL_ON,
				SETTINGS,
			),
		);
	});

	it('changes when status kind changes', () => {
		const idle = buildBodySignature(makeState({ status: status({ kind: 'idle' }) }), ALL_ON, SETTINGS);
		const generating = buildBodySignature(
			makeState({ status: status({ kind: 'generating', mode: 'full', startedAt: 5 }) }),
			ALL_ON,
			SETTINGS,
		);
		const error = buildBodySignature(
			makeState({ status: status({ kind: 'error', message: 'x' }) }),
			ALL_ON,
			SETTINGS,
		);
		const aborted = buildBodySignature(
			makeState({ status: status({ kind: 'aborted' }) }),
			ALL_ON,
			SETTINGS,
		);
		expect(new Set([idle, generating, error, aborted]).size).toBe(4);
	});

	it('changes when notePath changes', () => {
		const a = buildBodySignature(
			makeState({ insights: [makeInsight()], notePath: 'notes/a.md' }),
			ALL_ON,
			SETTINGS,
		);
		const b = buildBodySignature(
			makeState({ insights: [makeInsight()], notePath: 'notes/b.md' }),
			ALL_ON,
			SETTINGS,
		);
		expect(a).not.toBe(b);
	});

	it('changes when the category filter changes', () => {
		const state = makeState({ insights: [makeInsight()] });
		const filterOff = { ...ALL_ON, improvement: false };
		expect(buildBodySignature(state, ALL_ON, SETTINGS)).not.toBe(
			buildBodySignature(state, filterOff, SETTINGS),
		);
	});

	it('changes when autoRun or maxInsights settings change', () => {
		const state = makeState({ insights: [] });
		const base = buildBodySignature(state, ALL_ON, SETTINGS);
		expect(base).not.toBe(buildBodySignature(state, ALL_ON, { autoRun: false, maxInsights: 6 }));
		expect(base).not.toBe(buildBodySignature(state, ALL_ON, { autoRun: true, maxInsights: 12 }));
	});

	it('changes when the insight list changes (added/removed/reordered)', () => {
		const one = makeState({ insights: [makeInsight({ id: 'a' })] });
		const two = makeState({ insights: [makeInsight({ id: 'a' }), makeInsight({ id: 'b' })] });
		expect(buildBodySignature(one, ALL_ON, SETTINGS)).not.toBe(
			buildBodySignature(two, ALL_ON, SETTINGS),
		);
	});

	it('handles an empty insight list (empty-state inputs still vary)', () => {
		const empty = buildBodySignature(makeState({ insights: [] }), ALL_ON, SETTINGS);
		expect(empty).not.toBe(buildBodySignature(makeState({ insights: [makeInsight()] }), ALL_ON, SETTINGS));
		expect(empty).not.toBe(buildBodySignature(makeState({ insights: [], notePath: 'x.md' }), ALL_ON, SETTINGS));
	});
});
