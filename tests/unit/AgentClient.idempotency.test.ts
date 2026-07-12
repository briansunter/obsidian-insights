import { describe, it, expect, vi, beforeEach } from 'vitest';
import { App } from 'obsidian';
import {
	AgentClient,
	extractObservedPaths,
	type RunCallbacks,
} from '../../src/agent/AgentClient';
import { DEFAULT_SETTINGS, type InsightsSettings } from '../../src/settings';
import type { Insight, ReviseOps, RunRequest, ThinkingStep } from '../../src/types';

/**
 * Idempotency of the final submission tools. The protocol calls submit_insights
 * (full run) and revise_insights (revise run) exactly once. The execute handlers
 * used to invoke onSubmitFull / onReviseOps on every call, so a duplicate final
 * tool call could overwrite the first committed result. These tests pin the
 * guard: only the first call is accepted; later calls must not invoke the
 * callback again and must return an unsuccessful, provenance-free response.
 *
 * First-call behavior — cleaning, counts, callbacks, error handling, and the
 * wrapTool tool-result thinking step — must be preserved.
 *
 * The model is simulated by mocking `streamText`: the mock captures the `tools`
 * object it received and runs a per-test script that calls the final tool's
 * `execute` directly from the stream, exactly as the SDK would when the model
 * emits a tool-call.
 */

type CapturedTool = { execute: (args: unknown, ctx: unknown) => Promise<unknown> };

// vi.mock factories are hoisted above imports, so the bridge between the test
// body and the mocked streamText must be hoisted too.
const bridge = vi.hoisted(() => ({
	tools: null as Record<string, CapturedTool> | null,
	script: null as null | (() => Promise<void>),
}));

vi.mock('ai', async (importOriginal) => {
	const actual = await importOriginal<typeof import('ai')>();
	return {
		...actual,
		streamText: ((opts: { tools?: unknown }) => {
			bridge.tools = opts.tools ?? null;
			return {
				fullStream: (async function* () {
					// Drive the simulated model (it calls the final submission tool),
					// then yield a finish so run() completes the happy path.
					if (bridge.script) await bridge.script();
					yield {
						type: 'finish',
						finishReason: 'stop',
						usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
					};
				})(),
			};
		}) as unknown as typeof actual.streamText,
	};
});

const settings: InsightsSettings = { ...DEFAULT_SETTINGS, apiKey: 'test-key', qmdEnabled: false };

function makeRequest(): RunRequest {
	return {
		notePath: 'note.md',
		noteText: 'Some content for the note that is long enough to matter.',
		cursorLine: 1,
		guidance: '',
		enabledCategories: ['improvement', 'connection'],
	};
}

interface Recorded {
	onSubmitFull: Insight[][];
	onReviseOps: ReviseOps[];
	onDone: number;
	onError: Error[];
	thinking: ThinkingStep[];
}

function recordingCallbacks(): { recorded: Recorded; callbacks: RunCallbacks } {
	const recorded: Recorded = {
		onSubmitFull: [],
		onReviseOps: [],
		onDone: 0,
		onError: [],
		thinking: [],
	};
	const callbacks: RunCallbacks = {
		onSubmitFull: (insights) => {
			recorded.onSubmitFull.push(insights);
		},
		onReviseOps: (ops) => {
			recorded.onReviseOps.push(ops);
		},
		onThinkingStep: (step) => {
			recorded.thinking.push(step);
		},
		onError: (err) => {
			recorded.onError.push(err);
		},
		onDone: () => {
			recorded.onDone++;
		},
	};
	return { recorded, callbacks };
}

function finalTool(name: string): CapturedTool['execute'] {
	const t = bridge.tools?.[name];
	if (!t?.execute) throw new Error(`tool ${name} was not captured by the streamText mock`);
	return t.execute;
}

function toolResultSteps(recorded: Recorded, tool: string) {
	return recorded.thinking.filter(
		(s): s is Extract<ThinkingStep, { kind: 'tool-result' }> =>
			s.kind === 'tool-result' && s.tool === tool,
	);
}

function finishStep(recorded: Recorded): Extract<ThinkingStep, { kind: 'finish' }> | undefined {
	return recorded.thinking.find(
		(s): s is Extract<ThinkingStep, { kind: 'finish' }> => s.kind === 'finish',
	);
}

beforeEach(() => {
	bridge.tools = null;
	bridge.script = null;
});

describe('submit_insights idempotency', () => {
	it('accepts the first submission and ignores a later duplicate call', async () => {
		const app = new App();
		const { recorded, callbacks } = recordingCallbacks();
		const client = new AgentClient();

		const insight = {
			category: 'improvement' as const,
			title: 'Tighten the opening',
			body: 'The opening line restates the title.',
			source: { kind: 'current-note' as const, from: 1, to: 2 },
			confidence: 0.7,
		};

		const results: unknown[] = [];
		bridge.script = async () => {
			const submit = finalTool('submit_insights');
			results.push(await submit({ insights: [insight] }, undefined));
			// Duplicate final call — must not overwrite the committed result.
			results.push(await submit({ insights: [insight, insight] }, undefined));
		};

		await client.run({
			mode: 'full',
			app,
			settings,
			request: makeRequest(),
			signal: new AbortController().signal,
			callbacks,
		});

		// First call: accepted, cleaned, callback fired exactly once.
		expect(results[0]).toMatchObject({ ok: true, accepted: 1, rejected: 0 });
		expect(recorded.onSubmitFull).toHaveLength(1);
		expect(recorded.onSubmitFull[0]).toHaveLength(1);

		// Duplicate: unsuccessful, provenance-free, and does not re-invoke the callback.
		expect(results[1]).toMatchObject({ ok: false });
		expect((results[1] as { error?: unknown }).error).toEqual(expect.any(String));
		expect(extractObservedPaths(results[1])).toEqual([]);
		expect(recorded.onSubmitFull).toHaveLength(1);

		// Run completed via the first submission; the duplicate did not overwrite counts.
		expect(recorded.onDone).toBe(1);
		expect(recorded.onError).toEqual([]);
		expect(finishStep(recorded)?.insightCount).toBe(1);

		// tool-result thinking is still emitted for both calls; the duplicate is ok:false.
		const tr = toolResultSteps(recorded, 'submit_insights');
		expect(tr).toHaveLength(2);
		expect(tr[0]!.ok).toBe(true);
		expect(tr[1]!.ok).toBe(false);
		expect(tr[1]!.summary).toMatch(/^error:/);
	});
});

describe('revise_insights idempotency', () => {
	it('accepts the first revise and ignores a later duplicate call', async () => {
		const app = new App();
		const { recorded, callbacks } = recordingCallbacks();
		const client = new AgentClient();

		const results: unknown[] = [];
		bridge.script = async () => {
			const revise = finalTool('revise_insights');
			results.push(await revise({ drop: ['i1'], update: [], add: [] }, undefined));
			// Duplicate final call — must not overwrite the committed ops.
			results.push(await revise({ drop: ['i2'], update: [], add: [] }, undefined));
		};

		await client.run({
			mode: 'revise',
			app,
			settings,
			request: makeRequest(),
			existing: [],
			hunks: [],
			staleIds: new Set<string>(),
			driftedIds: new Set<string>(),
			signal: new AbortController().signal,
			callbacks,
		});

		// First call: accepted, callback fired exactly once with the first ops.
		expect(results[0]).toMatchObject({ ok: true, dropped: 1, updated: 0, added: 0 });
		expect(recorded.onReviseOps).toHaveLength(1);
		expect(recorded.onReviseOps[0]!.drop).toEqual(['i1']);

		// Duplicate: unsuccessful, provenance-free, and does not re-invoke the callback.
		expect(results[1]).toMatchObject({ ok: false });
		expect((results[1] as { error?: unknown }).error).toEqual(expect.any(String));
		expect(extractObservedPaths(results[1])).toEqual([]);
		expect(recorded.onReviseOps).toHaveLength(1);

		// Run completed via the first submission; the duplicate did not overwrite counts.
		expect(recorded.onDone).toBe(1);
		expect(recorded.onError).toEqual([]);
		expect(finishStep(recorded)?.insightCount).toBe(1);

		// tool-result thinking is still emitted for both calls; the duplicate is ok:false.
		const tr = toolResultSteps(recorded, 'revise_insights');
		expect(tr).toHaveLength(2);
		expect(tr[0]!.ok).toBe(true);
		expect(tr[1]!.ok).toBe(false);
		expect(tr[1]!.summary).toMatch(/^error:/);
	});
});
