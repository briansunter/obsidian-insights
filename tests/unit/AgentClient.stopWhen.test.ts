import { describe, it, expect, vi } from 'vitest';
import { App } from 'obsidian';
import { AgentClient, type RunCallbacks } from '../../src/agent/AgentClient';
import { DEFAULT_SETTINGS } from '../../src/settings';

/**
 * Cost guard: the run must stop right after the final submission tool, instead
 * of paying for another model turn once the result is committed. A stream error
 * after a committed submission must not report the run as failed.
 */
type StopCondition = (opts: { steps: Array<{ toolCalls: Array<{ toolName: string }> }> }) => boolean | PromiseLike<boolean>;

interface Bridge {
	stopWhen: unknown;
	tools: Record<string, { execute: (args: unknown, ctx: unknown) => Promise<unknown> }> | null;
	errorAfterSubmit: boolean;
}

const bridge = vi.hoisted((): Bridge => ({ stopWhen: undefined, tools: null, errorAfterSubmit: false }));

vi.mock('ai', async (importOriginal) => {
	const actual = await importOriginal<typeof import('ai')>();
	return {
		...actual,
		streamText: ((opts: { stopWhen?: unknown; tools?: unknown }) => {
			bridge.stopWhen = opts.stopWhen;
			bridge.tools = opts.tools as typeof bridge.tools;
			return {
				fullStream: (async function* () {
					if (bridge.errorAfterSubmit) {
						await bridge.tools!.submit_insights!.execute({ insights: [] }, {});
						yield { type: 'error', error: new Error('late failure') };
					}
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

async function stops(conditions: StopCondition[], toolName: string): Promise<boolean> {
	const steps = [{ toolCalls: [{ toolName }] }];
	for (const c of conditions) if (await c({ steps })) return true;
	return false;
}

describe('AgentClient stop conditions', () => {
	it('stops after submit_insights on a full run', async () => {
		bridge.errorAfterSubmit = false;
		const { cb } = callbacks();
		await new AgentClient().run({ mode: 'full', app: new App(), settings: { ...DEFAULT_SETTINGS, apiKey: 'k' }, request, signal: new AbortController().signal, callbacks: cb });
		const conditions = bridge.stopWhen as StopCondition[];
		expect(Array.isArray(conditions)).toBe(true);
		expect(await stops(conditions, 'submit_insights')).toBe(true);
		expect(await stops(conditions, 'read_note')).toBe(false);
	});

	it('stops after revise_insights on a revise run', async () => {
		bridge.errorAfterSubmit = false;
		const { cb } = callbacks();
		await new AgentClient().run({
			mode: 'revise', app: new App(), settings: { ...DEFAULT_SETTINGS, apiKey: 'k' }, request,
			existing: [], hunks: [], staleIds: new Set(), driftedIds: new Set(),
			signal: new AbortController().signal, callbacks: cb,
		});
		expect(await stops(bridge.stopWhen as StopCondition[], 'revise_insights')).toBe(true);
	});

	it('finishes a submitted run even if a later turn errors', async () => {
		bridge.errorAfterSubmit = true;
		const { seen, cb } = callbacks();
		await new AgentClient().run({ mode: 'full', app: new App(), settings: { ...DEFAULT_SETTINGS, apiKey: 'k' }, request, signal: new AbortController().signal, callbacks: cb });
		expect(seen.errors).toEqual([]);
		expect(seen.done).toBe(1);
	});
});
