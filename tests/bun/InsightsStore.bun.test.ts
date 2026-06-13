import { describe, it, expect, beforeEach } from 'bun:test';
import { InsightsStore } from '../../src/runner/InsightsStore';
import type { Insight } from '../../src/types';

function makeInsight(id: string): Insight {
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
});
