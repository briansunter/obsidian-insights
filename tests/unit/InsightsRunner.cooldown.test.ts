import { describe, it, expect } from 'vitest';
import { App, MarkdownView, TFile } from 'obsidian';
import { InsightsRunner } from '../../src/runner/InsightsRunner';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS, type InsightsSettings } from '../../src/settings';

/**
 * Regression coverage for the full-run cooldown scope.
 *
 * InsightsRunner used to store one global lastFullAt, so after a full run on
 * note A an automatic first run for a newly opened note B could be skipped
 * because the global cooldown was still active. Cooldown is now per note path:
 * A's full run records A's timestamp only and never blocks B.
 *
 * The cooldown gate sits in run() before the agent is invoked and before
 * store.startRun. With DEFAULT_SETTINGS (empty apiKey), a run that passes the
 * gate reaches the apiKey check and calls store.failRun('No API key set...') →
 * status 'error'; a run skipped by the gate returns early → status stays 'idle'
 * (left by clearForNote). That status is the agent-free marker these tests use:
 * 'idle' == skipped by cooldown, 'error' == proceeded past the gate.
 */
describe('InsightsRunner per-note full-run cooldown', () => {
	it('does not block note B when note A was just full-run', async () => {
		const app = new App();
		const store = new InsightsStore();
		const runner = new InsightsRunner({
			app,
			store,
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(makeMarkdownView('b.md'));

		// A was generated moments ago — its cooldown is wide open.
		seedLastFullAt(runner, 'a.md', Date.now());

		await runner.run({});

		// B has no prior full run, so it is not on cooldown and proceeds past the
		// gate to the apiKey check.
		expect(store.getState().status.kind).toBe('error');
	});

	it('blocks a repeat automatic run for the same note during its cooldown', async () => {
		const app = new App();
		const store = new InsightsStore();
		const runner = new InsightsRunner({
			app,
			store,
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(makeMarkdownView('a.md'));

		seedLastFullAt(runner, 'a.md', Date.now());

		await runner.run({});

		// Same note, still within cooldown → skipped before the apiKey check.
		expect(store.getState().status.kind).toBe('idle');
	});

	it('lets a force/manual run bypass the cooldown for the same note', async () => {
		const app = new App();
		const store = new InsightsStore();
		const runner = new InsightsRunner({
			app,
			store,
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(makeMarkdownView('a.md'));

		seedLastFullAt(runner, 'a.md', Date.now());

		await runner.run({ force: true });

		// force short-circuits the gate; the run proceeds to the apiKey check.
		expect(store.getState().status.kind).toBe('error');
	});

	it('permits a run once the note cooldown has elapsed', async () => {
		const app = new App();
		const store = new InsightsStore();
		const runner = new InsightsRunner({
			app,
			store,
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(makeMarkdownView('a.md'));

		// Set A's last full run to just past its cooldown window.
		const expiredAt = Date.now() - DEFAULT_SETTINGS.cooldownAfterFullMs - 1;
		seedLastFullAt(runner, 'a.md', expiredAt);

		await runner.run({});

		// Cooldown expired → run proceeds to the apiKey check.
		expect(store.getState().status.kind).toBe('error');
	});

	it('keeps A and B fully independent: A blocked, B not, from one seeded timestamp', async () => {
		const app = new App();
		const store = new InsightsStore();
		const runner = new InsightsRunner({
			app,
			store,
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;

		seedLastFullAt(runner, 'a.md', Date.now());

		// B is not blocked by A's just-recorded cooldown.
		ws.setActiveView(makeMarkdownView('b.md'));
		await runner.run({});
		expect(store.getState().status.kind).toBe('error');

		// A is still blocked by its own cooldown.
		ws.setActiveView(makeMarkdownView('a.md'));
		await runner.run({});
		expect(store.getState().status.kind).toBe('idle');
	});
});

/**
 * commitFull is where the per-note timestamp is recorded. It must record only
 * the committed note's path, and only after the commit actually succeeds (the
 * abort/active-note guards pass). Called directly via an internals cast, like
 * the active-note tests reach ensureRunNoteStillActive.
 */
describe('InsightsRunner commitFull records the cooldown timestamp per note', () => {
	it('records the committed note timestamp on a successful commit', () => {
		const app = new App();
		const store = new InsightsStore();
		const settings: InsightsSettings = DEFAULT_SETTINGS;
		const runner = new InsightsRunner({ app, store, getSettings: () => settings });
		const ws = app.workspace as unknown as MockWorkspace;
		// ensureRunNoteStillActive passes when the active note is the run's note.
		ws.setActiveView(makeMarkdownView('a.md'));

		// A different note's recent timestamp must be left untouched (per-note).
		const bAt = Date.now();
		seedLastFullAt(runner, 'b.md', bAt);

		const runCtx = makeRunCtx('a.md');
		const ok = commitFull(runner, runCtx, [], settings);

		expect(ok).toBe(true);
		const map = lastFullAtMap(runner);
		expect(map.get('a.md')).toBeGreaterThan(0);
		// b.md is preserved — recording a.md did not touch another note.
		expect(map.get('b.md')).toBe(bAt);
	});

	it('does not record a timestamp when the commit is aborted', () => {
		const app = new App();
		const store = new InsightsStore();
		const settings: InsightsSettings = DEFAULT_SETTINGS;
		const runner = new InsightsRunner({ app, store, getSettings: () => settings });
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(makeMarkdownView('a.md'));

		const ac = new AbortController();
		ac.abort();
		const runCtx = makeRunCtx('a.md', ac.signal);

		const ok = commitFull(runner, runCtx, [], settings);

		expect(ok).toBe(false);
		// Failed commit must not stamp a cooldown for this note.
		expect(lastFullAtMap(runner).has('a.md')).toBe(false);
	});
});

interface MockWorkspace {
	setActiveView(view: MarkdownView | null): void;
}

interface CooldownInternals {
	lastFullAtByPath: Map<string, number>;
	commitFull(runCtx: unknown, insights: unknown[], settings: InsightsSettings): boolean;
}

function makeMarkdownView(path: string, text = 'x'.repeat(50)): MarkdownView {
	const view = new MarkdownView();
	view.file = new TFile(path);
	view.editor.getValue = () => text;
	return view;
}

function makeRunCtx(notePath: string, signal?: AbortSignal): unknown {
	const ac = new AbortController();
	return {
		startedAt: 0,
		notePath,
		textAtStart: 'x'.repeat(50),
		signal: signal ?? ac.signal,
		mode: 'full',
		committed: false,
		skippedReason: null,
	};
}

function seedLastFullAt(runner: InsightsRunner, path: string, at: number): void {
	lastFullAtMap(runner).set(path, at);
}

function lastFullAtMap(runner: InsightsRunner): Map<string, number> {
	return (runner as unknown as CooldownInternals).lastFullAtByPath;
}

function commitFull(
	runner: InsightsRunner,
	runCtx: unknown,
	insights: unknown[],
	settings: InsightsSettings,
): boolean {
	return (runner as unknown as CooldownInternals).commitFull(runCtx, insights, settings);
}
