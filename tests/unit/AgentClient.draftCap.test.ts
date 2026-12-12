import { describe, it, expect, vi } from 'vitest';
import { App, type TFile } from 'obsidian';
import { AgentClient } from '../../src/agent/AgentClient';
import { DEFAULT_SETTINGS } from '../../src/settings';

/**
 * When the draft is over the per-run cap, vault tools must not hand the
 * omitted parts of the draft back to the model.
 */
type Exec = (args: unknown, ctx: unknown) => Promise<unknown>;
const bridge = vi.hoisted((): { tools: Record<string, { execute: Exec }> | null } => ({ tools: null }));

vi.mock('ai', async (importOriginal) => {
	const actual = await importOriginal<typeof import('ai')>();
	return {
		...actual,
		streamText: ((opts: { tools?: unknown }) => {
			bridge.tools = opts.tools as Record<string, { execute: Exec }>;
			return { fullStream: (async function* () { yield { type: 'finish', finishReason: 'stop', totalUsage: {} }; })() };
		}) as unknown as typeof actual.streamText,
	};
});

async function toolsFor(noteText: string) {
	const app = new App();
	(app.vault as unknown as { setFile(p: string, c: string): TFile }).setFile('draft.md', noteText);
	Object.assign(app.metadataCache, { resolvedLinks: {} });
	await new AgentClient().run({
		mode: 'full', app, settings: { ...DEFAULT_SETTINGS, apiKey: 'k', maxNoteChars: 2000 },
		request: { notePath: 'draft.md', noteText, cursorLine: 0, guidance: '', enabledCategories: ['improvement'] },
		signal: new AbortController().signal, callbacks: { onError: () => {}, onDone: () => {} },
	});
	return bridge.tools!;
}

describe('over-cap draft and vault tools', () => {
	const long = Array.from({ length: 200 }, (_, i) => `line ${i} needle`).join('\n') + 'x'.repeat(3000);

	it('refuses to read the draft or its outline', async () => {
		const tools = await toolsFor(long);
		for (const name of ['read_note', 'get_note_metadata']) {
			const res = await tools[name]!.execute({ path: 'draft.md', from: 1, to: 200 }, {}) as { ok: boolean; error?: string };
			expect(res.ok).toBe(false);
			expect(res.error).toContain('per-run limit');
		}
	});

	it('leaves the draft out of search results', async () => {
		const tools = await toolsFor(long);
		const res = await tools.search_vault!.execute({ query: 'needle', limit: 5 }, {}) as { hits: Array<{ path: string }> };
		expect(res.hits.map((h) => h.path)).not.toContain('draft.md');
	});

	it('still reads a draft that fits the cap', async () => {
		const tools = await toolsFor('short draft text');
		const res = await tools.read_note!.execute({ path: 'draft.md', from: 1, to: 5 }, {}) as { ok: boolean };
		expect(res.ok).toBe(true);
	});
});
