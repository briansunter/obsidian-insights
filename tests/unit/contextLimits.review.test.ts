import { describe, it, expect } from 'vitest';
import { App, MarkdownView, TFile } from 'obsidian';
import { redactFrontmatter, OMITTED_FRONTMATTER_LINE } from '../../src/agent/contextLimits';
import { buildRevisePrompt, buildUserPrompt } from '../../src/agent/prompts';
import { scoreLexical } from '../../src/agent/tools/lexicalCore';
import { contextNotes } from '../../src/agent/tools/contextNotes';
import { InsightsRunner } from '../../src/runner/InsightsRunner';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS, type InsightsSettings } from '../../src/settings';
import type { Insight, RunRequest } from '../../src/types';

/** Regressions for the round-2 review of the per-run limits and frontmatter rules. */
const req = (noteText: string, cursorLine = 0): RunRequest =>
	({ notePath: 'n.md', noteText, cursorLine, guidance: '', enabledCategories: ['improvement'] });

describe('frontmatter edge cases', () => {
	it('redacts frontmatter that starts with a byte-order mark', () => {
		expect(redactFrontmatter(['\uFEFF---', 'secret: x', '---', 'body'], false))
			.toEqual(['\uFEFF---', OMITTED_FRONTMATTER_LINE, '---', 'body']);
	});

	it('never previews unshared frontmatter in the revise digest', () => {
		const text = ['---', 'client: ACME secret', '---', 'body'].join('\n');
		const insight: Insight = {
			id: 'abc', category: 'improvement', title: 't', body: 'b',
			source: { kind: 'current-note', from: 2, to: 2 }, confidence: 1,
			originalAnchorText: 'client: ACME secret', currentAnchorText: 'client: ACME secret',
			anchorDriftScore: 0, stale: false, createdAt: 0, lastTouchedAt: 0,
		};
		const prompt = buildRevisePrompt({
			req: req(text), existing: [insight], hunks: [], staleIds: new Set(), driftedIds: new Set(),
			maxInsights: 3, maxDiffChars: 2000,
		}).text;
		expect(prompt).not.toContain('ACME');
	});

	it('does not let unshared frontmatter match a search', async () => {
		const file = new TFile('other.md');
		const app = {
			vault: { cachedRead: async () => '---\nclient: zebracorp\n---\nplain body' },
			metadataCache: { getFileCache: () => null },
		} as unknown as App;
		const deps = { app, getFiles: () => [file], maxFiles: 10, maxFileSizeKb: 100 };
		expect(await scoreLexical(deps, 'zebracorp')).toEqual([]);
		expect(await scoreLexical({ ...deps, fullFrontmatter: true }, 'zebracorp')).toHaveLength(1);
	});

	it('leaves out notes linked only from unshared frontmatter', () => {
		const draft = new TFile('draft.md');
		const secret = new TFile('Secret client.md');
		const body = new TFile('Body link.md');
		const files = new Map([draft, secret, body].map((f) => [f.path, f]));
		const app = {
			vault: { getAbstractFileByPath: (p: string) => files.get(p) ?? null },
			metadataCache: {
				resolvedLinks: { 'draft.md': { 'Secret client.md': 1, 'Body link.md': 1 } },
				getFileCache: () => ({ links: [{ link: 'Body link' }], frontmatterLinks: [{ link: 'Secret client' }] }),
				getFirstLinkpathDest: (l: string) => files.get(l + '.md') ?? null,
			},
			workspace: { getLeavesOfType: () => [] },
		} as unknown as App;
		expect(contextNotes(app, 'draft.md', false).map((f) => f.path)).toEqual(['draft.md', 'Body link.md']);
		expect(contextNotes(app, 'draft.md', true)).toHaveLength(3);
	});
});

describe('over-cap drafts', () => {
	it('keeps the cursor line even when it alone is longer than the cap', () => {
		const text = ['intro', 'q'.repeat(10000), 'outro'].join('\n');
		const prompt = buildUserPrompt(req(text, 1), { maxInsights: 3, maxNoteChars: 2000 });
		expect(prompt).toMatch(/2: q+…/);
		expect(prompt.length).toBeLessThan(4000);
	});

	it('drops a fix on a line the model only saw cut short', () => {
		const long = 'p'.repeat(3000);
		const text = [long, 'short line', ...Array.from({ length: 40 }, () => 'z'.repeat(100))].join('\n');
		const settings: InsightsSettings = { ...DEFAULT_SETTINGS, maxNoteChars: 2000 };
		const app = new App();
		const store = new InsightsStore();
		const runner = new InsightsRunner({ app, store, getSettings: () => settings });
		const view = new MarkdownView();
		view.file = new TFile('n.md');
		view.editor.getValue = () => text;
		(app.workspace as unknown as { setActiveView(v: MarkdownView): void }).setActiveView(view);
		const mk = (id: string, line: number): Insight => ({
			id, category: 'improvement', title: id, body: id, source: { kind: 'current-note', from: line, to: line },
			confidence: 0.9, originalAnchorText: '', currentAnchorText: '', anchorDriftScore: 0, stale: false,
			createdAt: 1, lastTouchedAt: 1, fix: { from: line, to: line, newText: 'replacement' },
		});
		(runner as unknown as { commitFull(c: unknown, i: Insight[], s: InsightsSettings): boolean }).commitFull(
			{ startedAt: 0, notePath: 'n.md', textAtStart: text, signal: new AbortController().signal, mode: 'full', committed: false, skippedReason: null },
			[mk('long', 1), mk('short', 2)], settings,
		);
		const byId = new Map(store.getState().insights.map((i) => [i.id, i]));
		expect(byId.get('long')!.fix).toBeUndefined();
		expect(byId.get('short')!.fix).toBeDefined();
	});
});
