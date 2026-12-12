import { describe, it, expect, vi } from 'vitest';
import { App } from 'obsidian';
import { AgentClient, type RunCallbacks } from '../../src/agent/AgentClient';
import { DEFAULT_SETTINGS } from '../../src/settings';

/**
 * Cost guard: the run must stop right after the final submission tool executes,
 * instead of paying for another model turn once the result is committed. A
 * submission call that never executed (invalid arguments) must not stop the
 * loop, so the model can correct itself. A failure after a committed submission
 * must not report the run as failed.
 */
type StopCondition = (opts: { steps: Array<{ toolCalls: Array<{ toolName: string }> }> }) => boolean | PromiseLike<boolean>;

interface Bridge {
	stopWhen: unknown;
	maxRetries?: number;
	tools: Record<string, { execute: (args: unknown, ctx: unknown) => Promise<unknown> }> | null;
	submit: string | null;
	after: 'none' | 'error-part' | 'throw';
}

const bridge = vi.hoisted((): Bridge => ({ stopWhen: undefined, tools: null, submit: null, after: 'none' }));

vi.mock('ai', async (importOriginal) => {
	const actual = await importOriginal<typeof import('ai')>();
	return {
		...actual,
		streamText: ((opts: { stopWhen?: unknown; tools?: unknown; maxRetries?: number }) => {
			bridge.stopWhen = opts.stopWhen;
			bridge.maxRetries = opts.maxRetries;
			bridge.tools = opts.tools as Bridge['tools'];
			return {
				fullStream: (async function* () {
					if (bridge.submit) await bridge.tools![bridge.submit]!.execute({}, {});
					if (bridge.after === 'error-part') yield { type: 'error', error: new Error('late failure') };
					if (bridge.after === 'throw') throw new Error('socket closed');
					yield { type: 'finish', finishReason: 'stop', totalUsage: {} };
				})(),
			};
		}) as unknown as typeof actual.streamText,
	};
});

function callbacks() {
	const seen = { done: 0, errors: [] as Error[] };
	const cb: RunCallbacks = {
		onError: (e) => seen.errors.push(e),
		onDone: () => { seen.done++; },
	};
	return { seen, cb };
}

const request = { notePath: 'n.md', noteText: 'text', cursorLine: 0, guidance: '', enabledCategories: ['improvement' as const] };
const settings = { ...DEFAULT_SETTINGS, apiKey: 'k' };

async function stops(toolName: string): Promise<boolean> {
	const steps = [{ toolCalls: [{ toolName }] }];
	for (const c of bridge.stopWhen as StopCondition[]) if (await c({ steps })) return true;
	return false;
}

function runFull(cb: RunCallbacks) {
	return new AgentClient().run({ mode: 'full', app: new App(), settings, request, signal: new AbortController().signal, callbacks: cb });
}

describe('AgentClient stop conditions', () => {
	it('stops once submit_insights has executed on a full run', async () => {
		Object.assign(bridge, { submit: 'submit_insights', after: 'none' });
		await runFull(callbacks().cb);
		expect(Array.isArray(bridge.stopWhen)).toBe(true);
		expect(await stops('submit_insights')).toBe(true);
	});

	it('keeps going when the submission never executed (e.g. invalid arguments)', async () => {
		Object.assign(bridge, { submit: null, after: 'none' });
		await runFull(callbacks().cb);
		expect(await stops('submit_insights')).toBe(false);
	});

	it('stops once revise_insights has executed on a revise run', async () => {
		Object.assign(bridge, { submit: 'revise_insights', after: 'none' });
		await new AgentClient().run({
			mode: 'revise', app: new App(), settings, request,
			existing: [], hunks: [], staleIds: new Set(), driftedIds: new Set(),
			signal: new AbortController().signal, callbacks: callbacks().cb,
		});
		expect(await stops('revise_insights')).toBe(true);
	});

	it.each(['error-part', 'throw'] as const)('finishes a submitted run even if a later turn fails (%s)', async (after) => {
		Object.assign(bridge, { submit: 'submit_insights', after });
		const { seen, cb } = callbacks();
		await runFull(cb);
		expect(seen.errors).toEqual([]);
		expect(seen.done).toBe(1);
	});

	it('makes one provider attempt for automatic runs and allows one retry for manual runs', async () => {
		Object.assign(bridge, { submit: 'submit_insights', after: 'none' });
		await new AgentClient().run({ mode: 'full', automatic: true, app: new App(), settings, request, signal: new AbortController().signal, callbacks: callbacks().cb });
		expect(bridge.maxRetries).toBe(0);
		await runFull(callbacks().cb);
		expect(bridge.maxRetries).toBe(1);
	});
});
