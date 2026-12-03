import { describe, it, expect, beforeEach } from 'bun:test';
import { InsightsStore } from '../../src/runner/InsightsStore';
import type { Insight } from '../../src/types';

function makeInsight(id: string, overrides: Partial<Insight> = {}): Insight {
	return {
		id,
		category: 'improvement',
		title: `Insight ${id}`,
		body: 'Body text',
		source: { kind: 'current-note', from: 1, to: 1 },
		confidence: 0.8,
		originalAnchorText: 'anchor',
		currentAnchorText: 'anchor',
		anchorDriftScore: 0,
		stale: false,
		createdAt: 1000,
		lastTouchedAt: 1000,
		...overrides,
	};
}

describe('InsightsStore (bun)', () => {
	let store: InsightsStore;

	beforeEach(() => {
		store = new InsightsStore();
	});

	it('starts idle with no insights', () => {
		const state = store.getState();
		expect(state.status.kind).toBe('idle');
		expect(state.insights).toHaveLength(0);
	});

	it('startRun sets generating status', () => {
		store.startRun('test.md', 'claude', 'full');
		expect(store.getState().status.kind).toBe('generating');
	});

	it('finishRun sets idle status', () => {
		store.startRun('test.md', 'claude', 'full');
		store.finishRun('full');
		expect(store.getState().status.kind).toBe('idle');
	});

	it('failRun sets error status', () => {
		store.failRun('oops');
		expect(store.getState().status.kind).toBe('error');
	});

	it('abortRun sets aborted status', () => {
		store.abortRun();
		expect(store.getState().status.kind).toBe('aborted');
	});

	it('dismissInsight removes insight and tracks id', () => {
		store.replaceInsights([makeInsight('a'), makeInsight('b')], 'note.md', 'claude', 'full');
		store.finishRun('full');
		store.dismissInsight('a');
		expect(store.getState().insights).toHaveLength(1);
		expect(store.getState().dismissedIds.has('a')).toBe(true);
	});

	it('clearForNote resets state for different note', () => {
		store.replaceInsights([makeInsight('x')], 'note.md', 'claude', 'full');
		store.finishRun('full');
		store.clearForNote('other.md');
		expect(store.getState().insights).toHaveLength(0);
	});

	it('clearForNote resets per-note metadata when switching notes', () => {
		store.startRun('note.md', 'claude', 'full');
		store.setSearchBackend('lexical');
		store.replaceInsights([makeInsight('x')], 'note.md', 'claude', 'full');
		store.finishRun('full');
		store.clearForNote('other.md');
		const state = store.getState();
		expect(state.lastRunAt).toBeNull();
		expect(state.lastLatencyMs).toBeNull();
		expect(state.lastMode).toBeNull();
		expect(state.searchBackend).toBeNull();
		expect(state.model).toBeNull();
	});

	it('clearForNote is a no-op for same note', () => {
		store.startRun('note.md', 'claude', 'full');
		store.replaceInsights([makeInsight('x')], 'note.md', 'claude', 'full');
		store.finishRun('full');
		store.clearForNote('note.md');
		expect(store.getState().insights).toHaveLength(1);
	});

	it('subscribe calls listener immediately and on updates', () => {
		const calls: number[] = [];
		store.subscribe(() => calls.push(1));
		store.abortRun();
		expect(calls).toHaveLength(2);
	});

	it('unsubscribe stops listener from receiving updates', () => {
		const calls: number[] = [];
		const unsub = store.subscribe(() => calls.push(1));
		unsub();
		store.abortRun();
		expect(calls).toHaveLength(1); // only initial call
	});

	describe('mergeKeyed extended change detection', () => {
		it('marks as updated when only the fix changes', () => {
			store.replaceInsights(
				[makeInsight('x', { fix: { from: 1, to: 1, newText: 'old' } })],
				'note.md',
				'claude',
				'full',
			);
			store.replaceInsights(
				[makeInsight('x', { fix: { from: 1, to: 1, newText: 'new' } })],
				'note.md',
				'claude',
				'full',
			);
			expect(store.getState().insights[0]!.isUpdated).toBe(true);
			expect(store.getState().insights[0]!.isNew).toBe(false);
		});

		it('marks as updated when fix is added (undefined -> object)', () => {
			store.replaceInsights([makeInsight('x')], 'note.md', 'claude', 'full');
			store.replaceInsights(
				[makeInsight('x', { fix: { from: 1, to: 1, newText: 'fix' } })],
				'note.md',
				'claude',
				'full',
			);
			expect(store.getState().insights[0]!.isUpdated).toBe(true);
		});

		it('marks as updated when confidence changes', () => {
			store.replaceInsights([makeInsight('x', { confidence: 0.5 })], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x', { confidence: 0.9 })], 'note.md', 'claude', 'full');
			expect(store.getState().insights[0]!.isUpdated).toBe(true);
		});

		it('marks as updated when currentAnchorText changes', () => {
			store.replaceInsights([makeInsight('x', { currentAnchorText: 'before' })], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x', { currentAnchorText: 'after' })], 'note.md', 'claude', 'full');
			expect(store.getState().insights[0]!.isUpdated).toBe(true);
		});

		it('marks as updated when anchorDriftScore changes', () => {
			store.replaceInsights([makeInsight('x', { anchorDriftScore: 0 })], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x', { anchorDriftScore: 0.42 })], 'note.md', 'claude', 'full');
			expect(store.getState().insights[0]!.isUpdated).toBe(true);
		});

		it('marks as updated when stale flips', () => {
			store.replaceInsights([makeInsight('x', { stale: false })], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x', { stale: true })], 'note.md', 'claude', 'full');
			expect(store.getState().insights[0]!.isUpdated).toBe(true);
		});

		it('marks as updated when category changes', () => {
			store.replaceInsights([makeInsight('x', { category: 'improvement' })], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x', { category: 'next-idea' })], 'note.md', 'claude', 'full');
			expect(store.getState().insights[0]!.isUpdated).toBe(true);
		});

		it('does not mark as updated when only timestamps change', () => {
			store.replaceInsights(
				[makeInsight('x', { createdAt: 1000, lastTouchedAt: 1000 })],
				'note.md',
				'claude',
				'full',
			);
			store.replaceInsights(
				[makeInsight('x', { createdAt: 9999, lastTouchedAt: 9999 })],
				'note.md',
				'claude',
				'full',
			);
			expect(store.getState().insights[0]!.isUpdated).toBe(false);
			expect(store.getState().insights[0]!.isNew).toBe(false);
		});

		it('does not mark as updated when all card-relevant fields are unchanged', () => {
			store.replaceInsights([makeInsight('x')], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x')], 'note.md', 'claude', 'full');
			expect(store.getState().insights[0]!.isUpdated).toBe(false);
		});

		it('still preserves an incoming isUpdated flag when no fields changed', () => {
			store.replaceInsights([makeInsight('x')], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x', { isUpdated: true })], 'note.md', 'claude', 'full');
			expect(store.getState().insights[0]!.isUpdated).toBe(true);
		});
	});
});
