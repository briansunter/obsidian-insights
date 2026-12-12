import { describe, it, expect, vi, afterEach } from 'vitest';
import { App, MarkdownView, TFile } from 'obsidian';
import { InsightsRunner, AUTO_RETRY_BASE_MS } from '../../src/runner/InsightsRunner';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS, type InsightsSettings } from '../../src/settings';
import type { RunCallbacks } from '../../src/agent/AgentClient';

/**
 * Cost and lifecycle guards for automatic (edit-triggered) runs:
 * - a new automatic trigger waits for the in-flight run instead of aborting it;
 * - automatic runs back off after a failure, manual runs do not;
 * - a stalled run times out and reports an error instead of spinning forever.
 */
interface MockWorkspace {
	setActiveView(view: MarkdownView | null): void;
}

type AgentOpts = { mode: string; signal: AbortSignal; callbacks: RunCallbacks };

interface Internals {
	agent: { run(opts: AgentOpts): Promise<void> };
}

function setup(overrides: Partial<InsightsSettings> = {}, runTimeoutMs?: number) {
	const app = new App();
	const store = new InsightsStore();
	const settings: InsightsSettings = { ...DEFAULT_SETTINGS, apiKey: 'k', cooldownAfterFullMs: 0, ...overrides };
	const runner = new InsightsRunner({ app, store, getSettings: () => settings, runTimeoutMs });
	const view = new MarkdownView();
	view.file = new TFile('note.md');
	let text = 'x'.repeat(200);
	view.editor.getValue = () => text;
	(app.workspace as unknown as MockWorkspace).setActiveView(view);
	return { app, store, runner, setText: (t: string) => { text = t; }, internals: runner as unknown as Internals };
}

afterEach(() => {
	vi.useRealTimers();
});

describe('automatic run coalescing', () => {
	it('waits for the in-flight run instead of aborting it, then runs once more', async () => {
		const { runner, internals, setText } = setup();
		const calls: AgentOpts[] = [];
		let release!: () => void;
		internals.agent = {
			run: (opts) => {
				calls.push(opts);
				if (calls.length === 1) return new Promise<void>((resolve) => { release = resolve; });
				opts.callbacks.onDone();
				return Promise.resolve();
			},
		};

		const first = runner.run({ reason: 'edit' });
		await Promise.resolve();
		expect(calls).toHaveLength(1);

		setText('y'.repeat(300));
		const second = runner.run({ reason: 'edit' });
		const third = runner.run({ reason: 'edit' });
		await Promise.resolve();
		expect(calls[0]!.signal.aborted).toBe(false);
		expect(calls).toHaveLength(1);

		release();
		await Promise.all([first, second, third]);
		expect(calls[0]!.signal.aborted).toBe(false);
		// One follow-up for both queued triggers, not two.
		expect(calls).toHaveLength(2);
	});

	it('a manual regenerate still aborts the in-flight run', async () => {
		const { runner, internals } = setup();
		const calls: AgentOpts[] = [];
		internals.agent = {
			run: (opts) => {
				calls.push(opts);
				if (calls.length === 1) return new Promise<void>((resolve) => opts.signal.addEventListener('abort', () => resolve()));
				return Promise.resolve();
			},
		};
		const first = runner.run({ reason: 'edit' });
		await Promise.resolve();
		await runner.run({ force: true, reason: 'manual' });
		await first;
		expect(calls[0]!.signal.aborted).toBe(true);
		expect(calls.length).toBeGreaterThanOrEqual(2);
	});
});

describe('automatic run coalescing after abort', () => {
	it('a waiting trigger gives up when the runner is aborted (note switch or unload)', async () => {
		const { runner, internals } = setup();
		const calls: AgentOpts[] = [];
		internals.agent = {
			run: (opts) => {
				calls.push(opts);
				return new Promise<void>((resolve) => opts.signal.addEventListener('abort', () => resolve()));
			},
		};
		const first = runner.run({ reason: 'edit' });
		await Promise.resolve();
		const waiting = runner.run({ reason: 'edit' });
		runner.abort();
		await Promise.all([first, waiting]);
		expect(calls).toHaveLength(1);
	});
});

describe('automatic run backoff', () => {
	it('skips automatic runs after a failure until the backoff elapses', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const { runner, store, internals } = setup();
		let calls = 0;
		internals.agent = {
			run: (opts) => {
				calls++;
				opts.callbacks.onError(new Error('401 Unauthorized'));
				return Promise.resolve();
			},
		};

		await runner.run({ reason: 'edit' });
		expect(calls).toBe(1);
		const status = store.getState().status;
		expect(status.kind === 'error' && status.message).toContain('401 Unauthorized');
		expect(status.kind === 'error' && status.message).toContain('Regenerate');

		await runner.run({ reason: 'edit' });
		expect(calls).toBe(1);

		vi.setSystemTime(Date.now() + AUTO_RETRY_BASE_MS + 1);
		await runner.run({ reason: 'edit' });
		expect(calls).toBe(2);

		// The second failure doubles the pause.
		vi.setSystemTime(Date.now() + AUTO_RETRY_BASE_MS + 1);
		await runner.run({ reason: 'edit' });
		expect(calls).toBe(2);
	});

	it('never blocks a manual run, and resetAutoRetry clears the pause', async () => {
		const { runner, internals } = setup();
		let calls = 0;
		internals.agent = {
			run: (opts) => {
				calls++;
				opts.callbacks.onError(new Error('429'));
				return Promise.resolve();
			},
		};
		await runner.run({ reason: 'edit' });
		await runner.run({ force: true, reason: 'manual' });
		expect(calls).toBe(2);
		await runner.run({ reason: 'edit' });
		expect(calls).toBe(2);
		runner.resetAutoRetry();
		await runner.run({ reason: 'edit' });
		expect(calls).toBe(3);
	});
});

describe('run timeout', () => {
	it('does not touch the status of a run that superseded it', async () => {
		vi.useFakeTimers();
		const { runner, store, internals } = setup({}, 1000);
		const calls: AgentOpts[] = [];
		internals.agent = {
			run: (opts) => {
				calls.push(opts);
				if (calls.length === 1) {
					// Ignore the abort for a while, as a slow stream teardown would.
					return new Promise<void>((resolve) => setTimeout(resolve, 5000));
				}
				return new Promise<void>(() => {});
			},
		};
		const first = runner.run({ force: true, reason: 'manual' });
		await Promise.resolve();
		void runner.run({ force: true, reason: 'manual' });
		await Promise.resolve();
		expect(calls).toHaveLength(2);
		// Past the first run's timeout; it was already aborted by the second run.
		await vi.advanceTimersByTimeAsync(5000 - 1);
		vi.advanceTimersByTime(1);
		await first;
		expect(store.getState().status.kind).toBe('generating');
	});

	it('aborts a stalled run and reports an error', async () => {
		const { runner, store, internals } = setup({}, 20);
		let signal: AbortSignal | undefined;
		internals.agent = {
			run: (opts) => {
				signal = opts.signal;
				return new Promise<void>((resolve) => opts.signal.addEventListener('abort', () => resolve()));
			},
		};
		await runner.run({ force: true, reason: 'manual' });
		expect(signal?.aborted).toBe(true);
		const status = store.getState().status;
		expect(status.kind).toBe('error');
		expect(status.kind === 'error' && status.message).toContain('did not finish');
	});
});
