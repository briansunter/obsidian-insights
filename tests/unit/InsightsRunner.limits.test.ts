import { describe, it, expect } from 'vitest';
import { App, MarkdownView, TFile } from 'obsidian';
import { InsightsRunner } from '../../src/runner/InsightsRunner';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS, type InsightsSettings } from '../../src/settings';
import type { RunRequest } from '../../src/types';

/**
 * The runner tells the user when a draft was cut to the per-run cap, keeps the
 * recently edited lines in what is sent, and marks edit-triggered runs as
 * automatic so they make a single provider attempt.
 */
interface Captured { mode: string; automatic?: boolean; request: RunRequest }

function setup(text: string, overrides: Partial<InsightsSettings> = {}) {
	const app = new App();
	const store = new InsightsStore();
	const settings: InsightsSettings = { ...DEFAULT_SETTINGS, apiKey: 'k', cooldownAfterFullMs: 0, ...overrides };
	const runner = new InsightsRunner({ app, store, getSettings: () => settings });
	const view = new MarkdownView();
	view.file = new TFile('long.md');
	let current = text;
	view.editor.getValue = () => current;
	(app.workspace as unknown as { setActiveView(v: MarkdownView): void }).setActiveView(view);
	const calls: Captured[] = [];
	(runner as unknown as { agent: { run(o: Captured): Promise<void> } }).agent = {
		run: async (o) => { calls.push(o); },
	};
	return { store, runner, calls, setText: (t: string) => { current = t; } };
}

const longText = Array.from({ length: 600 }, (_, i) => `line ${i + 1} ${'w'.repeat(60)}`).join('\n');

describe('per-run note cap', () => {
	it('shows a sidebar notice when the draft is over the cap', async () => {
		const { store, runner } = setup(longText, { maxNoteChars: 5000 });
		await runner.run({ force: true, reason: 'manual' });
		expect(store.getState().notice).toContain('5,000-character limit');
	});

	it('shows no notice for a draft under the cap', async () => {
		const { store, runner } = setup('short draft '.repeat(20));
		await runner.run({ force: true, reason: 'manual' });
		expect(store.getState().notice).toBeNull();
	});

	it('passes recently edited lines along when a full run cuts the draft', async () => {
		const { runner, calls, setText } = setup(longText, { maxNoteChars: 5000, incrementalEnabled: false });
		// Seed a snapshot through a committed run.
		(runner as unknown as { agent: { run(o: { callbacks: { onSubmitFull?(i: unknown[]): void; onDone(): void } }): Promise<void> } }).agent = {
			run: async (o) => { o.callbacks.onSubmitFull?.([]); o.callbacks.onDone(); },
		};
		await runner.run({ force: true, reason: 'manual' });
		const lines = longText.split('\n');
		lines[449] = 'an edited line far from the cursor';
		setText(lines.join('\n'));
		(runner as unknown as { agent: { run(o: Captured): Promise<void> } }).agent = { run: async (o) => { calls.push(o); } };
		await runner.run({ reason: 'edit' });
		expect(calls.at(-1)!.request.focusLines).toContain(449);
	});

	it('marks edit-triggered runs automatic and manual runs not', async () => {
		const { runner, calls } = setup('short draft '.repeat(20));
		await runner.run({ reason: 'edit' });
		await runner.run({ force: true, reason: 'manual' });
		expect(calls.map((c) => c.automatic)).toEqual([true, false]);
	});
});
