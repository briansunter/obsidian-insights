import { describe, it, expect } from 'vitest';
import { App, MarkdownView, TFile } from 'obsidian';
import { InsightsRunner } from '../../src/runner/InsightsRunner';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS, type InsightsSettings } from '../../src/settings';
import type { Insight } from '../../src/types';

/**
 * Regression coverage for full-run source range validation.
 *
 * commitRevise has always rejected current-note source ranges that violate the
 * anchor invariants (from < 1, to < from, or to beyond the note's line count).
 * commitFull used to accept whatever the model returned: attachAnchors clamps
 * the captured anchor text to the note bounds but leaves Insight.source
 * untouched, so an out-of-bounds range could be committed — producing wrong
 * citation labels/jump targets and unsafe fix context. commitFull now applies
 * the same invariants as commitRevise and drops offending insights.
 *
 * commitFull is reached via an internals cast, like the cooldown and
 * citationProvenance tests reach it. textAtStart drives the line count the
 * range is validated against; the editor-text guard is satisfied because the
 * shared workspace mock's iterateAllLeaves is a no-op (returns null → pass).
 */
interface MockWorkspace {
	setActiveView(view: MarkdownView | null): void;
}

interface MockVault {
	setFile(path: string, content: string, size?: number, mtime?: number): TFile;
}

interface RunnerInternals {
	commitFull(runCtx: unknown, insights: unknown[], settings: InsightsSettings): boolean;
}

// Five-line note → lineCount 5. Boundary-valid ranges include from=1,to=1 and
// from=5,to=5; anything past 5 is out of bounds.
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

function makeRunCtx(notePath: string, textAtStart: string): unknown {
	return {
		startedAt: 0,
		notePath,
		textAtStart,
		signal: new AbortController().signal,
		mode: 'full',
		committed: false,
		skippedReason: null,
	};
}

function currentInsight(id: string, from: number, to: number, confidence = 0.9): Insight {
	return {
		id,
		category: 'improvement',
		title: id,
		body: `current-note insight ${id}`,
		source: { kind: 'current-note', from, to },
		confidence,
		originalAnchorText: '',
		currentAnchorText: '',
		anchorDriftScore: 0,
		stale: false,
		createdAt: 0,
		lastTouchedAt: 0,
	};
}

function vaultInsight(id: string, path: string, confidence = 0.8): Insight {
	return {
		id,
		category: 'connection',
		title: id,
		body: `points at ${path}`,
		source: { kind: 'vault-note', path, from: 1, to: 1 },
		confidence,
		originalAnchorText: '',
		currentAnchorText: '',
		anchorDriftScore: 0,
		stale: false,
		createdAt: 0,
		lastTouchedAt: 0,
	};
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

function committedIds(store: InsightsStore): string[] {
	return store.getState().insights.map((i) => i.id);
}

describe('InsightsRunner commitFull current-note range validation', () => {
	it('keeps valid current-note ranges within the note bounds', () => {
		const { store, runner } = makeRunner();
		const ok = commitFull(runner, NOTE_TEXT, [
			currentInsight('valid-start', 1, 1),
			currentInsight('valid-span', 2, 4),
			currentInsight('valid-boundary', NOTE_LINE_COUNT, NOTE_LINE_COUNT),
		]);

		expect(ok).toBe(true);
		expect(committedIds(store).sort()).toEqual([
			'valid-boundary',
			'valid-span',
			'valid-start',
		]);
	});

	it('drops a current-note range with from below 1', () => {
		const { store, runner } = makeRunner();
		const ok = commitFull(runner, NOTE_TEXT, [
			currentInsight('keep', 1, 1),
			currentInsight('drop-from-below-1', 0, 2),
		]);

		expect(ok).toBe(true);
		expect(committedIds(store)).toEqual(['keep']);
	});

	it('drops a current-note range with to below from', () => {
		const { store, runner } = makeRunner();
		const ok = commitFull(runner, NOTE_TEXT, [
			currentInsight('keep', 1, 1),
			currentInsight('drop-to-below-from', 3, 2),
		]);

		expect(ok).toBe(true);
		expect(committedIds(store)).toEqual(['keep']);
	});

	it('drops a current-note range with to beyond the line count', () => {
		const { store, runner } = makeRunner();
		const ok = commitFull(runner, NOTE_TEXT, [
			currentInsight('keep', 1, 1),
			currentInsight('drop-to-beyond', 1, NOTE_LINE_COUNT + 1),
		]);

		expect(ok).toBe(true);
		expect(committedIds(store)).toEqual(['keep']);
	});

	it('drops a current-note range that starts beyond the line count', () => {
		const { store, runner } = makeRunner();
		const ok = commitFull(runner, NOTE_TEXT, [
			currentInsight('keep', 1, 1),
			currentInsight('drop-start-beyond', NOTE_LINE_COUNT + 1, NOTE_LINE_COUNT + 1),
		]);

		expect(ok).toBe(true);
		expect(committedIds(store)).toEqual(['keep']);
	});

	it('keeps a valid vault-note alongside a valid current-note (TFile backstop intact)', () => {
		// The existing TFile/provenance backstop must still keep a vault-note whose
		// path is an existing file, and still drop one whose path is missing —
		// range validation must not weaken it. A valid current-note survives too.
		const { app, store, runner } = makeRunner();
		seedVaultFile(app, 'vault/real.md', 'real content');

		const ok = commitFull(runner, NOTE_TEXT, [
			currentInsight('cur', 2, 4),
			vaultInsight('real-vault', 'vault/real.md'),
			vaultInsight('missing-vault', 'vault/missing.md', 0.5),
		]);

		expect(ok).toBe(true);
		expect(committedIds(store).sort()).toEqual(['cur', 'real-vault']);
	});

	it('drops an out-of-bounds current-note but keeps valid siblings in the same commit', () => {
		// Mixed batch: one valid current-note, one invalid current-note, one valid
		// vault-note. Only the invalid current-note is dropped; the rest survive.
		const { app, store, runner } = makeRunner();
		seedVaultFile(app, 'vault/real.md', 'real content');

		const ok = commitFull(runner, NOTE_TEXT, [
			currentInsight('cur-ok', 1, NOTE_LINE_COUNT),
			currentInsight('cur-bad', 1, NOTE_LINE_COUNT + 5),
			vaultInsight('real-vault', 'vault/real.md'),
		]);

		expect(ok).toBe(true);
		expect(committedIds(store).sort()).toEqual(['cur-ok', 'real-vault']);
	});
});
