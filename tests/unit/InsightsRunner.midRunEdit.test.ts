import { describe, it, expect } from 'vitest';
import { App, MarkdownView, TFile } from 'obsidian';
import { InsightsRunner } from '../../src/runner/InsightsRunner';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS, type InsightsSettings } from '../../src/settings';
import type { Insight, ReviseOps } from '../../src/types';
import type { RunSnapshot } from '../../src/runner/runnerTypes';

/**
 * Edits made while a run is in flight used to discard the whole result, so a
 * user who kept typing paid for the run and saw nothing. The committer now keeps
 * the snapshot against the text the run saw and displays the insights
 * re-anchored onto the live text. Anchors that vanished are stale and lose their
 * fix; fixes only follow an exact anchor match.
 */
interface MockWorkspace {
	setActiveView(view: MarkdownView | null): void;
}

interface RunnerInternals {
	commitFull(runCtx: unknown, insights: Insight[], settings: InsightsSettings): boolean;
	commitRevise(runCtx: unknown, ops: ReviseOps, settings: InsightsSettings, base: Insight[]): boolean;
	snapshotByPath: Map<string, RunSnapshot>;
}

const START = 'alpha line\nbeta line\ngamma line';

function setup(liveText: string) {
	const app = new App();
	const store = new InsightsStore();
	const runner = new InsightsRunner({ app, store, getSettings: () => DEFAULT_SETTINGS });
	const view = new MarkdownView();
	view.file = new TFile('active.md');
	view.editor.getValue = () => liveText;
	(app.workspace as unknown as MockWorkspace).setActiveView(view);
	return { store, runner: runner as unknown as RunnerInternals };
}

function runCtx(mode: 'full' | 'revise' = 'full') {
	return {
		startedAt: 0,
		notePath: 'active.md',
		textAtStart: START,
		signal: new AbortController().signal,
		mode,
		committed: false,
		skippedReason: null,
	};
}

function anchored(id: string, line: number, withFix = true): Insight {
	const text = START.split('\n')[line - 1]!;
	return {
		id,
		category: 'improvement',
		title: id,
		body: id,
		source: { kind: 'current-note', from: line, to: line },
		confidence: 0.9,
		originalAnchorText: text,
		currentAnchorText: text,
		anchorDriftScore: 0,
		stale: false,
		createdAt: 1,
		lastTouchedAt: 1,
		...(withFix ? { fix: { from: line, to: line, newText: text.toUpperCase() } } : {}),
	};
}

describe('commits after the note changed mid-run', () => {
	it('keeps a full run and re-anchors it onto lines the user inserted above', () => {
		const { store, runner } = setup('new intro\n' + START);
		const ok = runner.commitFull(runCtx(), [anchored('b', 2)], DEFAULT_SETTINGS);

		expect(ok).toBe(true);
		const shown = store.getState().insights[0]!;
		expect(shown.source).toEqual({ kind: 'current-note', from: 3, to: 3 });
		expect(shown.fix).toMatchObject({ from: 3, to: 3 });
		expect(shown.stale).toBe(false);
		// The diff baseline stays on the text the run actually saw.
		expect(runner.snapshotByPath.get('active.md')!.text).toBe(START);
		expect(store.getState().thinking.some((s) => s.kind === 'text' && s.text.includes('re-anchored'))).toBe(true);
	});

	it('marks an insight whose anchor was rewritten as stale and drops its fix', () => {
		const { store, runner } = setup('alpha line\nsomething else entirely\ngamma line');
		runner.commitFull(runCtx(), [anchored('b', 2)], DEFAULT_SETTINGS);

		const shown = store.getState().insights[0]!;
		expect(shown.stale).toBe(true);
		expect(shown.fix).toBeUndefined();
	});

	it('re-anchors revise results too', () => {
		const { store, runner } = setup('new intro\n' + START);
		const ok = runner.commitRevise(
			runCtx('revise'),
			{ drop: [], update: [], add: [anchored('c', 3, false)] },
			DEFAULT_SETTINGS,
			[anchored('a', 1, false)],
		);

		expect(ok).toBe(true);
		const byId = new Map(store.getState().insights.map((i) => [i.id, i]));
		expect(byId.get('a')!.source).toMatchObject({ from: 2, to: 2 });
		expect(byId.get('c')!.source).toMatchObject({ from: 4, to: 4 });
		expect(runner.snapshotByPath.get('active.md')!.insights.map((i) => i.source)).toEqual([
			{ kind: 'current-note', from: 1, to: 1 },
			{ kind: 'current-note', from: 3, to: 3 },
		]);
	});
});
