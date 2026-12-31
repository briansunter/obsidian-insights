import { describe, it, expect } from 'vitest';
import { App, MarkdownView, TFile } from 'obsidian';
import { InsightsRunner } from '../../src/runner/InsightsRunner';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS, type InsightsSettings } from '../../src/settings';

/**
 * Regression coverage for currentController cleanup after an agent rejection.
 *
 * run() used to clear this.currentController only on the happy path after the
 * agent await resolved. If this.agent.run() rejected, the cleanup was skipped
 * and a stale AbortController stayed pinned on the runner — the next run would
 * abort() a dead controller, and loadForActiveNote()/abort() would act on a
 * controller whose run had already failed. The await is now wrapped in a
 * try/finally that clears currentController whenever it still points at this
 * run's controller, so a rejection cannot leave it stale and a newer run is
 * never cleared.
 *
 * The agent is a private field with no injection seam, so this test reaches it
 * the same way the cooldown/fullCommit tests reach private state: through an
 * internals cast. We swap in a fake agent whose run() rejects (an unexpected
 * failure the real AgentClient currently absorbs via its own try/catch, but the
 * runner must still defend against), force a run past every gate (force bypasses
 * paused + minNoteChars + the cooldown block; a non-empty apiKey clears the key
 * check), and assert the controller is cleared in the finally even though the
 * await threw — and that error propagation is intact.
 */

interface MockWorkspace {
	setActiveView(view: MarkdownView | null): void;
}

interface RunnerInternals {
	agent: { run(opts: unknown): Promise<void> };
	currentController: AbortController | null;
}

function makeMarkdownView(path: string, text: string): MarkdownView {
	const view = new MarkdownView();
	view.file = new TFile(path);
	view.editor.getValue = () => text;
	return view;
}

function makeSettings(overrides: Partial<InsightsSettings> = {}): InsightsSettings {
	// A non-empty apiKey clears run()'s key gate so a forced run reaches the
	// agent await where this.currentController is set.
	return { ...DEFAULT_SETTINGS, apiKey: 'test-key', ...overrides };
}

function internals(runner: InsightsRunner): RunnerInternals {
	return runner as unknown as RunnerInternals;
}

describe('InsightsRunner currentController cleanup after an agent rejection', () => {
	it('clears the run controller even though this.agent.run() rejects', async () => {
		const app = new App();
		const store = new InsightsStore();
		const runner = new InsightsRunner({
			app,
			store,
			getSettings: () => makeSettings(),
		});
		(app.workspace as unknown as MockWorkspace).setActiveView(
			makeMarkdownView('active.md', 'x'.repeat(60)),
		);

		// Swap in a fake agent that rejects, simulating an unexpected agent failure.
		const agentError = new Error('boom');
		internals(runner).agent = {
			run: async () => {
				throw agentError;
			},
		};

		// Error propagation is preserved: the rejection still surfaces from run().
		await expect(runner.run({ force: true })).rejects.toBe(agentError);

		// The run's controller must not survive the rejection.
		expect(internals(runner).currentController).toBeNull();
		expect(store.getState().status.kind).toBe('error');
	});

	it('does not clear a newer run controller when an older run rejects', async () => {
		const app = new App();
		const store = new InsightsStore();
		const runner = new InsightsRunner({
			app,
			store,
			getSettings: () => makeSettings(),
		});
		(app.workspace as unknown as MockWorkspace).setActiveView(
			makeMarkdownView('active.md', 'x'.repeat(60)),
		);

		// Simulate a newer run superseding this run's controller during the await:
		// the fake agent installs a fresh controller (the newer run) before
		// rejecting the older run. The older run's finally must leave the newer
		// controller in place rather than nulling it.
		const newer = new AbortController();
		internals(runner).agent = {
			run: async () => {
				internals(runner).currentController = newer;
				throw new Error('boom');
			},
		};

		await expect(runner.run({ force: true })).rejects.toThrow('boom');

		expect(internals(runner).currentController).toBe(newer);
	});
});

describe('InsightsRunner manual stop', () => {
	it('updates status immediately and ignores callbacks that arrive after the abort', async () => {
		const app = new App();
		const store = new InsightsStore();
		const runner = new InsightsRunner({ app, store, getSettings: makeSettings });
		(app.workspace as unknown as MockWorkspace).setActiveView(makeMarkdownView('active.md', 'draft'));
		let resolve!: () => void;
		const done = new Promise<void>((finish) => { resolve = finish; });
		internals(runner).agent = {
			run: async (options) => {
				await done;
				const { callbacks } = options as { callbacks: { onError(err: Error): void; onDone(): void } };
				callbacks.onError(new Error('late'));
				callbacks.onDone();
			},
		};
		const run = runner.run({ force: true });
		const signal = internals(runner).currentController?.signal;
		expect(store.getState().status.kind).toBe('generating');
		runner.abort();
		expect(signal?.aborted).toBe(true);
		expect(store.getState().status.kind).toBe('aborted');
		resolve();
		await run;
		expect(store.getState().status.kind).toBe('aborted');
	});
});
