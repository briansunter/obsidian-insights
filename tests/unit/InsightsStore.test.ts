import { describe, it, expect, vi, beforeEach } from 'vitest';
import { InsightsStore } from '../../src/runner/InsightsStore';
import type { Insight } from '../../src/types';

function makeInsight(id: string, overrides: Partial<Insight> = {}): Insight {
	return {
		id,
		category: 'improvement',
		title: `Insight ${id}`,
		body: 'Some body',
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

describe('InsightsStore', () => {
	let store: InsightsStore;

	beforeEach(() => {
		store = new InsightsStore();
	});

	describe('getState', () => {
		it('starts with idle status and empty insights', () => {
			const state = store.getState();
			expect(state.status.kind).toBe('idle');
			expect(state.insights).toHaveLength(0);
			expect(state.dismissedIds.size).toBe(0);
			expect(state.notePath).toBeNull();
		});
	});

	describe('subscribe', () => {
		it('immediately calls listener with current state', () => {
			const listener = vi.fn();
			store.subscribe(listener);
			expect(listener).toHaveBeenCalledOnce();
			expect(listener).toHaveBeenCalledWith(store.getState());
		});

		it('calls listener on each state update', () => {
			const listener = vi.fn();
			store.subscribe(listener);
			store.startRun('note.md', 'claude', 'full');
			expect(listener).toHaveBeenCalledTimes(2);
		});

		it('returns an unsubscribe function', () => {
			const listener = vi.fn();
			const unsub = store.subscribe(listener);
			unsub();
			store.startRun('note.md', 'claude', 'full');
			expect(listener).toHaveBeenCalledOnce(); // only the initial call
		});

		it('supports multiple listeners', () => {
			const l1 = vi.fn();
			const l2 = vi.fn();
			store.subscribe(l1);
			store.subscribe(l2);
			store.abortRun();
			expect(l1).toHaveBeenCalledTimes(2);
			expect(l2).toHaveBeenCalledTimes(2);
		});
	});

	describe('startRun', () => {
		it('sets status to generating', () => {
			store.startRun('note.md', 'claude-haiku', 'full');
			const state = store.getState();
			expect(state.status.kind).toBe('generating');
			if (state.status.kind === 'generating') {
				expect(state.status.mode).toBe('full');
			}
		});

		it('stores the note path and model', () => {
			store.startRun('my/note.md', 'gpt-4', 'revise');
			const state = store.getState();
			expect(state.notePath).toBe('my/note.md');
			expect(state.model).toBe('gpt-4');
		});

		it('clears thinking steps', () => {
			store.pushThinkingStep({ kind: 'text', text: 'hello', at: 1 });
			store.startRun('note.md', 'claude', 'full');
			expect(store.getState().thinking).toHaveLength(0);
		});

		it('clears searchBackend', () => {
			store.setSearchBackend('lexical');
			store.startRun('note.md', 'claude', 'full');
			expect(store.getState().searchBackend).toBeNull();
		});
	});

	describe('setSearchBackend', () => {
		it('stores the backend', () => {
			store.setSearchBackend('lexical');
			expect(store.getState().searchBackend).toBe('lexical');
		});

		it('updates when called again', () => {
			store.setSearchBackend('lexical');
			store.setSearchBackend('lexical');
			expect(store.getState().searchBackend).toBe('lexical');
		});
	});

	describe('pushThinkingStep', () => {
		it('appends steps to the thinking array', () => {
			store.pushThinkingStep({ kind: 'text', text: 'thinking...', at: 1 });
			expect(store.getState().thinking).toHaveLength(1);
		});

		it('trims to MAX_THINKING_STEPS (200) when overflow occurs', () => {
			for (let i = 0; i < 205; i++) {
				store.pushThinkingStep({ kind: 'text', text: `step ${i}`, at: i });
			}
			expect(store.getState().thinking).toHaveLength(200);
		});

		it('keeps the most recent steps when trimming', () => {
			for (let i = 0; i < 205; i++) {
				store.pushThinkingStep({ kind: 'text', text: `step ${i}`, at: i });
			}
			const thinking = store.getState().thinking;
			expect((thinking[0] as { text: string }).text).toBe('step 5');
		});
	});

	describe('replaceInsights', () => {
		it('stores new insights', () => {
			const insights = [makeInsight('a'), makeInsight('b')];
			store.replaceInsights(insights, 'note.md', 'claude', 'full');
			expect(store.getState().insights).toHaveLength(2);
		});

		it('filters out dismissed insights', () => {
			store.dismissInsight('a');
			const insights = [makeInsight('a'), makeInsight('b')];
			store.replaceInsights(insights, 'note.md', 'claude', 'full');
			expect(store.getState().insights).toHaveLength(1);
			expect(store.getState().insights[0]!.id).toBe('b');
		});

		it('marks new insights as isNew when not seen before', () => {
			const insights = [makeInsight('fresh')];
			store.replaceInsights(insights, 'note.md', 'claude', 'full');
			expect(store.getState().insights[0]!.isNew).toBe(true);
		});

		it('marks existing insight as isUpdated when title changes', () => {
			store.replaceInsights([makeInsight('x', { title: 'Old Title' })], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x', { title: 'New Title' })], 'note.md', 'claude', 'full');
			expect(store.getState().insights[0]!.isUpdated).toBe(true);
			expect(store.getState().insights[0]!.isNew).toBe(false);
		});

		it('preserves isUpdated flag from incoming insight', () => {
			store.replaceInsights([makeInsight('x')], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x', { isUpdated: true })], 'note.md', 'claude', 'full');
			expect(store.getState().insights[0]!.isUpdated).toBe(true);
		});

		it('does not mark as updated when body/title/source unchanged', () => {
			store.replaceInsights([makeInsight('x')], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x')], 'note.md', 'claude', 'full');
			expect(store.getState().insights[0]!.isUpdated).toBe(false);
		});

		it('marks as updated when body changes', () => {
			store.replaceInsights([makeInsight('x', { body: 'Old' })], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x', { body: 'New' })], 'note.md', 'claude', 'full');
			expect(store.getState().insights[0]!.isUpdated).toBe(true);
		});

		it('marks as updated when source changes', () => {
			store.replaceInsights([makeInsight('x', { source: { kind: 'current-note', from: 1, to: 1 } })], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x', { source: { kind: 'current-note', from: 2, to: 2 } })], 'note.md', 'claude', 'full');
			expect(store.getState().insights[0]!.isUpdated).toBe(true);
		});
	});

	describe('replaceInsights extended change detection', () => {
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
			store.replaceInsights([makeInsight('x', { createdAt: 1000, lastTouchedAt: 1000 })], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x', { createdAt: 9999, lastTouchedAt: 9999 })], 'note.md', 'claude', 'full');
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

	describe('finishRun', () => {
		it('sets status to idle', () => {
			store.startRun('note.md', 'claude', 'full');
			store.finishRun('full');
			expect(store.getState().status.kind).toBe('idle');
		});

		it('filters dismissed insights from current state', () => {
			store.replaceInsights([makeInsight('kept'), makeInsight('gone')], 'note.md', 'claude', 'full');
			store.dismissInsight('gone');
			store.finishRun('full');
			expect(store.getState().insights).toHaveLength(1);
			expect(store.getState().insights[0]!.id).toBe('kept');
		});

		it('preserves isNew flag from replaceInsights-merged state', () => {
			// After replaceInsights, 'fresh' should be isNew=true
			store.replaceInsights([makeInsight('fresh')], 'note.md', 'claude', 'full');
			store.finishRun('full');
			expect(store.getState().insights[0]!.isNew).toBe(true);
		});

		it('preserves isUpdated flag from replaceInsights-merged state', () => {
			store.replaceInsights([makeInsight('x', { title: 'Old' })], 'note.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x', { title: 'New' })], 'note.md', 'claude', 'full');
			// state.insights now has isUpdated=true; finishRun must preserve it
			store.finishRun('full');
			expect(store.getState().insights[0]!.isUpdated).toBe(true);
		});

		it('sets lastRunAt and lastLatencyMs', () => {
			store.startRun('note.md', 'claude', 'full');
			store.finishRun('full');
			expect(store.getState().lastRunAt).not.toBeNull();
			expect(store.getState().lastLatencyMs).not.toBeNull();
			expect(store.getState().lastLatencyMs).toBeGreaterThanOrEqual(0);
		});

		it('uses Date.now() as startedAt when status is not generating', () => {
			store.finishRun('full');
			expect(store.getState().lastLatencyMs).toBeGreaterThanOrEqual(0);
		});

		it('sets lastMode', () => {
			store.finishRun('revise');
			expect(store.getState().lastMode).toBe('revise');
		});
	});

	describe('refresh', () => {
		it('triggers listeners without changing state content', () => {
			const listener = vi.fn();
			store.subscribe(listener);
			const callsBefore = listener.mock.calls.length;
			store.refresh();
			expect(listener.mock.calls.length).toBe(callsBefore + 1);
			// State content identical
			expect(listener.mock.calls.at(-1)![0]).toEqual(store.getState());
		});
	});

	describe('failRun', () => {
		it('sets status to error with message', () => {
			store.failRun('Something went wrong');
			const status = store.getState().status;
			expect(status.kind).toBe('error');
			if (status.kind === 'error') {
				expect(status.message).toBe('Something went wrong');
			}
		});
	});

	describe('abortRun', () => {
		it('sets status to aborted', () => {
			store.startRun('note.md', 'claude', 'full');
			store.abortRun();
			expect(store.getState().status.kind).toBe('aborted');
		});
	});

	describe('clearForNote', () => {
		it('clears state when switching to a different note', () => {
			store.startRun('note1.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x')], 'note1.md', 'claude', 'full');
			store.finishRun('full');
			store.clearForNote('note2.md');
			const state = store.getState();
			expect(state.notePath).toBe('note2.md');
			expect(state.insights).toHaveLength(0);
			expect(state.status.kind).toBe('idle');
		});

		it('does nothing when called with the same note path', () => {
			store.startRun('note1.md', 'claude', 'full');
			store.replaceInsights([makeInsight('x')], 'note1.md', 'claude', 'full');
			store.finishRun('full');
			store.clearForNote('note1.md'); // same path
			expect(store.getState().insights).toHaveLength(1);
		});

		it('clears dismissedIds when switching notes', () => {
			store.dismissInsight('x');
			store.clearForNote('other.md');
			expect(store.getState().dismissedIds.size).toBe(0);
		});

		it('resets all per-note metadata when switching notes', () => {
			store.startRun('note1.md', 'claude', 'full');
			store.setSearchBackend('lexical');
			store.replaceInsights([makeInsight('x')], 'note1.md', 'claude', 'full');
			store.finishRun('full');
			// Sanity: metadata is populated before the switch.
			const before = store.getState();
			expect(before.lastRunAt).not.toBeNull();
			expect(before.lastLatencyMs).not.toBeNull();
			expect(before.lastMode).toBe('full');
			expect(before.searchBackend).toBe('lexical');
			expect(before.model).toBe('claude');

			store.clearForNote('note2.md');
			const state = store.getState();
			expect(state.lastRunAt).toBeNull();
			expect(state.lastLatencyMs).toBeNull();
			expect(state.lastMode).toBeNull();
			expect(state.searchBackend).toBeNull();
			expect(state.model).toBeNull();
		});

		it('preserves metadata when called with the same note path', () => {
			store.startRun('note1.md', 'claude', 'full');
			store.setSearchBackend('lexical');
			store.replaceInsights([makeInsight('x')], 'note1.md', 'claude', 'full');
			store.finishRun('revise');
			const before = store.getState();
			store.clearForNote('note1.md'); // same path — early return
			const state = store.getState();
			expect(state.lastRunAt).toBe(before.lastRunAt);
			expect(state.lastLatencyMs).toBe(before.lastLatencyMs);
			expect(state.lastMode).toBe(before.lastMode);
			expect(state.searchBackend).toBe(before.searchBackend);
			expect(state.model).toBe(before.model);
		});
	});

	describe('dismissInsight', () => {
		it('removes the insight from the list', () => {
			store.replaceInsights([makeInsight('a'), makeInsight('b')], 'note.md', 'claude', 'full');
			store.finishRun('full');
			store.dismissInsight('a');
			expect(store.getState().insights).toHaveLength(1);
			expect(store.getState().insights[0]!.id).toBe('b');
		});

		it('adds id to dismissedIds', () => {
			store.dismissInsight('x');
			expect(store.getState().dismissedIds.has('x')).toBe(true);
		});

		it('prevents dismissed insight from reappearing in replaceInsights', () => {
			store.dismissInsight('gone');
			store.replaceInsights([makeInsight('gone'), makeInsight('kept')], 'note.md', 'claude', 'full');
			expect(store.getState().insights.map((i) => i.id)).not.toContain('gone');
		});
	});

	describe('clearTransientFlags', () => {
		it('sets isNew and isUpdated to false on all insights', () => {
			store.replaceInsights(
				[makeInsight('a', { isNew: true }), makeInsight('b', { isUpdated: true })],
				'note.md',
				'claude',
				'full',
			);
			store.finishRun('full');
			expect(store.getState().insights).toHaveLength(2);
			store.clearTransientFlags();
			for (const insight of store.getState().insights) {
				expect(insight.isNew).toBe(false);
				expect(insight.isUpdated).toBe(false);
			}
		});
	});

	it('remembers dismissals for the originating note, including a cross-note apply', () => {
		store.clearForNote('draft.md');
		store.clearForNote('reference.md');
		store.dismissInsight('applied', 'draft.md');
		expect(store.getState().dismissedIds.size).toBe(0);
		store.clearForNote('draft.md');
		store.replaceInsights([makeInsight('applied')], 'draft.md', 'model', 'full');
		expect(store.getState().insights).toEqual([]);
	});
});
