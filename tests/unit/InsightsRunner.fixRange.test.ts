import { describe, it, expect } from 'vitest';
import { App, MarkdownView, TFile } from 'obsidian';
import {
	InsightsRunner,
	isValidCurrentNoteFixRange,
} from '../../src/runner/InsightsRunner';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS, type InsightsSettings } from '../../src/settings';
import type { Insight, InsightFix, ReviseOps } from '../../src/types';

/**
 * Regression coverage for InsightFix range hardening.
 *
 * InsightFixSchema only checks that from/to are positive integers with to >=
 * from — it does not check whether the cited range fits the note. applyFix
 * clamps an out-of-range fix to the note bounds, which silently edits a
 * different line than the model cited. commitFull and commitRevise now sanitize
 * current-note fixes at commit time: an out-of-range fix is stripped (the
 * insight is kept) so no unsafe one-click edit is ever stored. vault-note fixes
 * are always stripped: the run never snapshots the other note's lines, so the
 * edit could not be verified against its current content before applying.
 *
 * commitFull and commitRevise are reached via an internals cast, like the
 * fullCommit and citationProvenance tests reach them. textAtStart drives the
 * line count the fix range is validated against; the editor-text guard is
 * satisfied because the shared workspace mock's iterateAllLeaves is a no-op
 * (returns null → pass), and the active-note guard is satisfied by seeding the
 * mock's active view with the run's note path.
 */
interface MockWorkspace {
	setActiveView(view: MarkdownView | null): void;
}

interface MockVault {
	setFile(path: string, content: string, size?: number, mtime?: number): TFile;
}

interface RunnerInternals {
	commitFull(runCtx: unknown, insights: unknown[], settings: InsightsSettings): boolean;
	commitRevise(
		runCtx: unknown,
		ops: ReviseOps,
		settings: InsightsSettings,
		baseInsights: Insight[],
	): boolean;
}

// Five-line note → lineCount 5. A boundary-valid fix reaches to == 5; anything
// past 5 is out of bounds.
const NOTE_TEXT = 'line one\nline two\nline three\nline four\nline five';
const NOTE_LINE_COUNT = NOTE_TEXT.split('\n').length; // 5

function seedVaultFile(app: App, path: string, content = 'content'): void {
	(app.vault as unknown as MockVault).setFile(path, content);
}

function makeMarkdownView(path: string, text = NOTE_TEXT): MarkdownView {
	const view = new MarkdownView();
	view.file = new TFile(path);
	view.editor.getValue = () => text;
	return view;
}

function makeRunCtx(notePath: string, textAtStart: string, mode: 'full' | 'revise' = 'full'): unknown {
	return {
		startedAt: 0,
		notePath,
		textAtStart,
		signal: new AbortController().signal,
		mode,
		committed: false,
		skippedReason: null,
	};
}

function fix(from: number, to: number, newText = 'fixed'): InsightFix {
	return { from, to, newText };
}

function currentInsight(
	id: string,
	opts: { from?: number; to?: number; fix?: InsightFix; confidence?: number } = {},
): Insight {
	const from = opts.from ?? 1;
	const to = opts.to ?? 1;
	const insight: Insight = {
		id,
		category: 'improvement',
		title: id,
		body: `current-note insight ${id}`,
		source: { kind: 'current-note', from, to },
		confidence: opts.confidence ?? 0.9,
		originalAnchorText: '',
		currentAnchorText: '',
		anchorDriftScore: 0,
		stale: false,
		createdAt: 0,
		lastTouchedAt: 0,
	};
	if (opts.fix) insight.fix = opts.fix;
	return insight;
}

function vaultInsight(id: string, path: string, opts: { fix?: InsightFix; confidence?: number } = {}): Insight {
	const insight: Insight = {
		id,
		category: 'connection',
		title: id,
		body: `points at ${path}`,
		source: { kind: 'vault-note', path, from: 1, to: 1 },
		confidence: opts.confidence ?? 0.8,
		originalAnchorText: '',
		currentAnchorText: '',
		anchorDriftScore: 0,
		stale: false,
		createdAt: 0,
		lastTouchedAt: 0,
	};
	if (opts.fix) insight.fix = opts.fix;
	return insight;
}

function makeRunner(): { app: App; store: InsightsStore; runner: InsightsRunner } {
	const app = new App();
	const store = new InsightsStore();
	const runner = new InsightsRunner({
		app,
		store,
		getSettings: () => DEFAULT_SETTINGS,
	});
	const ws = app.workspace as unknown as MockWorkspace;
	ws.setActiveView(makeMarkdownView('active.md'));
	return { app, store, runner };
}

function commitFull(runner: InsightsRunner, textAtStart: string, insights: Insight[]): boolean {
	return (runner as unknown as RunnerInternals).commitFull(
		makeRunCtx('active.md', textAtStart),
		insights,
		DEFAULT_SETTINGS,
	);
}

function commitRevise(
	runner: InsightsRunner,
	textAtStart: string,
	ops: ReviseOps,
	baseInsights: Insight[],
): boolean {
	return (runner as unknown as RunnerInternals).commitRevise(
		makeRunCtx('active.md', textAtStart, 'revise'),
		ops,
		DEFAULT_SETTINGS,
		baseInsights,
	);
}

function insightById(store: InsightsStore): Map<string, Insight> {
	return new Map(store.getState().insights.map((i) => [i.id, i]));
}

describe('isValidCurrentNoteFixRange', () => {
	it('accepts a single-line fix at the start of the note', () => {
		expect(isValidCurrentNoteFixRange({ from: 1, to: 1 }, NOTE_LINE_COUNT)).toBe(true);
	});

	it('accepts a fix whose to lands exactly on the line count', () => {
		expect(isValidCurrentNoteFixRange({ from: NOTE_LINE_COUNT, to: NOTE_LINE_COUNT }, NOTE_LINE_COUNT)).toBe(true);
		expect(isValidCurrentNoteFixRange({ from: 1, to: NOTE_LINE_COUNT }, NOTE_LINE_COUNT)).toBe(true);
	});

	it('rejects a fix with from below 1', () => {
		expect(isValidCurrentNoteFixRange({ from: 0, to: 2 }, NOTE_LINE_COUNT)).toBe(false);
	});

	it('rejects a fix with to below from', () => {
		expect(isValidCurrentNoteFixRange({ from: 3, to: 2 }, NOTE_LINE_COUNT)).toBe(false);
	});

	it('rejects a fix whose to exceeds the line count', () => {
		expect(isValidCurrentNoteFixRange({ from: 1, to: NOTE_LINE_COUNT + 1 }, NOTE_LINE_COUNT)).toBe(false);
	});

	it('rejects a fix that starts beyond the line count', () => {
		expect(isValidCurrentNoteFixRange({ from: NOTE_LINE_COUNT + 1, to: NOTE_LINE_COUNT + 1 }, NOTE_LINE_COUNT)).toBe(false);
	});
});

describe('commitFull current-note fix hardening', () => {
	it('keeps the insight but strips an invalid current-note fix', () => {
		const { store, runner } = makeRunner();
		const ok = commitFull(runner, NOTE_TEXT, [
			currentInsight('bad-fix', { from: 1, to: 1, fix: fix(1, NOTE_LINE_COUNT + 1) }),
		]);

		expect(ok).toBe(true);
		const committed = insightById(store);
		expect([...committed.keys()]).toEqual(['bad-fix']);
		expect(committed.get('bad-fix')!.fix).toBeUndefined();
	});

	it('keeps a valid current-note fix', () => {
		const { store, runner } = makeRunner();
		const ok = commitFull(runner, NOTE_TEXT, [
			currentInsight('good-fix', { from: 1, to: 1, fix: fix(1, 2) }),
		]);

		expect(ok).toBe(true);
		expect(insightById(store).get('good-fix')!.fix).toEqual(fix(1, 2));
	});

	it('preserves a boundary-valid fix (to == lineCount)', () => {
		const { store, runner } = makeRunner();
		const ok = commitFull(runner, NOTE_TEXT, [
			currentInsight('boundary', { from: 1, to: 1, fix: fix(NOTE_LINE_COUNT, NOTE_LINE_COUNT) }),
		]);

		expect(ok).toBe(true);
		expect(insightById(store).get('boundary')!.fix).toEqual(fix(NOTE_LINE_COUNT, NOTE_LINE_COUNT));
	});

	it('strips only the invalid fix in a mixed batch', () => {
		const { store, runner } = makeRunner();
		const ok = commitFull(runner, NOTE_TEXT, [
			currentInsight('valid-fix', { from: 1, to: 1, fix: fix(1, 1) }),
			currentInsight('invalid-fix', { from: 2, to: 2, fix: fix(2, NOTE_LINE_COUNT + 3) }),
		]);

		expect(ok).toBe(true);
		const byId = insightById(store);
		expect(byId.get('valid-fix')!.fix).toEqual(fix(1, 1));
		expect(byId.get('invalid-fix')!.fix).toBeUndefined();
	});

	it('strips vault-note fixes because their target lines cannot be verified', () => {
		const { app, store, runner } = makeRunner();
		seedVaultFile(app, 'vault/real.md', 'real content');
		const farOutOfActiveBounds = fix(1, 9999);

		const ok = commitFull(runner, NOTE_TEXT, [
			vaultInsight('vf', 'vault/real.md', { fix: farOutOfActiveBounds }),
		]);

		expect(ok).toBe(true);
		// The insight is kept, but its unverifiable one-click edit is not.
		expect(insightById(store).get('vf')).toBeDefined();
		expect(insightById(store).get('vf')!.fix).toBeUndefined();
	});
});

describe('commitRevise current-note fix hardening', () => {
	it('strips an invalid fix from a revise add but keeps the add', () => {
		const { store, runner } = makeRunner();
		const ok = commitRevise(
			runner,
			NOTE_TEXT,
			{
				drop: [],
				update: [],
				add: [currentInsight('add-bad-fix', { from: 1, to: 1, fix: fix(1, NOTE_LINE_COUNT + 1) })],
			},
			[],
		);

		expect(ok).toBe(true);
		const committed = insightById(store);
		expect([...committed.keys()]).toEqual(['add-bad-fix']);
		expect(committed.get('add-bad-fix')!.fix).toBeUndefined();
	});

	it('keeps a valid fix on a revise add', () => {
		const { store, runner } = makeRunner();
		const ok = commitRevise(
			runner,
			NOTE_TEXT,
			{
				drop: [],
				update: [],
				add: [currentInsight('add-good-fix', { from: 1, to: 1, fix: fix(1, 1) })],
			},
			[],
		);

		expect(ok).toBe(true);
		expect(insightById(store).get('add-good-fix')!.fix).toEqual(fix(1, 1));
	});

	it('clears the old fix when an update supplies an invalid fix, retaining other updated fields', () => {
		const { store, runner } = makeRunner();
		const base = currentInsight('u1', { from: 1, to: 1, fix: fix(1, 1) });

		const ok = commitRevise(
			runner,
			NOTE_TEXT,
			{
				drop: [],
				update: [{ id: 'u1', body: 'refreshed body', fix: fix(1, NOTE_LINE_COUNT + 5) }],
				add: [],
			},
			[base],
		);

		expect(ok).toBe(true);
		const committed = insightById(store).get('u1')!;
		expect(committed.body).toBe('refreshed body');
		// The invalid replacement clears the previously-valid fix rather than
		// keeping it or storing the unsafe one.
		expect(committed.fix).toBeUndefined();
	});

	it('clears the fix on an explicit fix:null update', () => {
		const { store, runner } = makeRunner();
		const base = currentInsight('u1', { from: 1, to: 1, fix: fix(1, 1) });

		const ok = commitRevise(
			runner,
			NOTE_TEXT,
			{ drop: [], update: [{ id: 'u1', fix: null }], add: [] },
			[base],
		);

		expect(ok).toBe(true);
		expect(insightById(store).get('u1')!.fix).toBeUndefined();
	});

	it('preserves the current fix when an update omits the fix field and the fix is valid', () => {
		const { store, runner } = makeRunner();
		const base = currentInsight('u1', { from: 1, to: 1, fix: fix(1, 1) });

		const ok = commitRevise(
			runner,
			NOTE_TEXT,
			{ drop: [], update: [{ id: 'u1', body: 'new body' }], add: [] },
			[base],
		);

		expect(ok).toBe(true);
		const committed = insightById(store).get('u1')!;
		expect(committed.body).toBe('new body');
		expect(committed.fix).toEqual(fix(1, 1));
	});

	it('re-sanitizes an unchanged legacy/base insight that carries an out-of-bounds fix', () => {
		// A base insight that is neither dropped nor updated keeps a fix from an
		// earlier run. If the note has since shrunk (or the fix predates this
		// hardening), the fix is now out of bounds; revise must clear it so no
		// unsafe one-click edit persists.
		const { store, runner } = makeRunner();
		const base = currentInsight('legacy', { from: 1, to: 1, fix: fix(1, NOTE_LINE_COUNT + 2) });

		const ok = commitRevise(runner, NOTE_TEXT, { drop: [], update: [], add: [] }, [base]);

		expect(ok).toBe(true);
		const committed = insightById(store);
		expect([...committed.keys()]).toEqual(['legacy']);
		expect(committed.get('legacy')!.fix).toBeUndefined();
	});

	it('strips vault-note fixes on revise because their target lines cannot be verified', () => {
		const { app, store, runner } = makeRunner();
		seedVaultFile(app, 'vault/real.md', 'real content');
		const farOutOfActiveBounds = fix(1, 9999);

		const ok = commitRevise(
			runner,
			NOTE_TEXT,
			{
				drop: [],
				update: [],
				add: [vaultInsight('vf', 'vault/real.md', { fix: farOutOfActiveBounds })],
			},
			[],
		);

		expect(ok).toBe(true);
		expect(insightById(store).get('vf')).toBeDefined();
		expect(insightById(store).get('vf')!.fix).toBeUndefined();
	});
	it('keeps distinct vault citations during revision when their anchor text is empty', () => {
		const { app, store, runner } = makeRunner();
		for (const path of ['one.md', 'two.md']) seedVaultFile(app, path);
		const adds = [vaultInsight('first', 'one.md'), vaultInsight('second', 'two.md')];
		commitRevise(runner, NOTE_TEXT, { drop: [], update: [], add: adds }, []);
		expect(store.getState().insights.map((insight) => insight.id)).toEqual(['first', 'second']);
	});

});
