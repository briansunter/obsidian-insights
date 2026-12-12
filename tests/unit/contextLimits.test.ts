import { describe, it, expect } from 'vitest';
import { TFile, type App } from 'obsidian';
import {
	OMITTED_FRONTMATTER_LINE,
	capExcerpt,
	numberLines,
	redactFrontmatter,
	selectNoteLines,
	shareableFrontmatter,
} from '../../src/agent/contextLimits';
import { buildRevisePrompt, buildUserPrompt, exceedsNoteCap } from '../../src/agent/prompts';
import { readNote } from '../../src/agent/tools/readNote';
import { getNoteMetadata } from '../../src/agent/tools/getNoteMetadata';
import { DEFAULT_SETTINGS, normalizeSettings } from '../../src/settings';
import type { RunRequest } from '../../src/types';

const FRONTMATTER = [
	'---',
	'title: Draft',
	'author: Jane Private',
	'tags:',
	'  - essay',
	'  - draft',
	'client: ACME secret',
	'aliases: [Working draft]',
	'notes: |',
	'  internal remark',
	'---',
	'# Heading',
	'Body text.',
];

describe('redactFrontmatter', () => {
	it('keeps only title, tags and aliases (with their list items) and keeps line numbers', () => {
		const out = redactFrontmatter(FRONTMATTER, false);
		expect(out).toHaveLength(FRONTMATTER.length);
		expect(out).toEqual([
			'---',
			'title: Draft',
			OMITTED_FRONTMATTER_LINE,
			'tags:',
			'  - essay',
			'  - draft',
			OMITTED_FRONTMATTER_LINE,
			'aliases: [Working draft]',
			OMITTED_FRONTMATTER_LINE,
			OMITTED_FRONTMATTER_LINE,
			'---',
			'# Heading',
			'Body text.',
		]);
	});

	it('sends everything when full frontmatter is enabled', () => {
		expect(redactFrontmatter(FRONTMATTER, true)).toEqual(FRONTMATTER);
	});

	it('leaves notes without a closed frontmatter block untouched', () => {
		const lines = ['---', 'secret: x', 'no closing fence'];
		expect(redactFrontmatter(lines, false)).toEqual(lines);
		expect(redactFrontmatter(['plain', 'author: x'], false)).toEqual(['plain', 'author: x']);
	});

	it('filters a frontmatter object the same way', () => {
		expect(shareableFrontmatter({ title: 'T', Tags: ['a'], aliases: ['b'], author: 'x' }, false))
			.toEqual({ title: 'T', Tags: ['a'], aliases: ['b'] });
		expect(shareableFrontmatter({ author: 'x' }, true)).toEqual({ author: 'x' });
	});
});

describe('selectNoteLines and numberLines', () => {
	const lines = Array.from({ length: 200 }, (_, i) => `line ${i + 1} ${'x'.repeat(40)}`);

	it('returns null when the note fits the cap', () => {
		expect(selectNoteLines(['a', 'b'], { maxChars: 100, cursorLine: 0 })).toBeNull();
	});

	it('keeps windows around the cursor and edited lines within the budget', () => {
		const chosen = selectNoteLines(lines, { maxChars: 1000, cursorLine: 10, focusLines: [150] })!;
		expect(chosen.has(10)).toBe(true);
		expect(chosen.has(150)).toBe(true);
		expect(chosen.has(9) && chosen.has(11) && chosen.has(149) && chosen.has(151)).toBe(true);
		expect(chosen.has(80)).toBe(false);
		const used = [...chosen].reduce((sum, i) => sum + lines[i]!.length + 1, 0);
		expect(used).toBeLessThanOrEqual(1000);
	});

	it('marks gaps so the model knows lines were not sent', () => {
		const text = numberLines(['a', 'b', 'c', 'd', 'e'], new Set([0, 3]));
		expect(text).toBe('1: a\n… lines 2–3 not sent …\n4: d\n… lines 5–5 not sent …');
	});

	it('caps an excerpt on a line boundary', () => {
		expect(capExcerpt(['aaaa', 'bbbb', 'cccc'], 10)).toEqual({ lines: ['aaaa', 'bbbb'], truncated: true });
		expect(capExcerpt(['aa'], 10)).toEqual({ lines: ['aa'], truncated: false });
		expect(capExcerpt(['x'.repeat(50)], 10).lines[0]!.length).toBe(10);
	});
});

function request(noteText: string, cursorLine = 0, focusLines?: number[]): RunRequest {
	return { notePath: 'n.md', noteText, cursorLine, guidance: '', enabledCategories: ['improvement'], focusLines };
}

describe('prompt limits', () => {
	const long = Array.from({ length: 400 }, (_, i) => `sentence number ${i + 1} ${'y'.repeat(60)}`).join('\n');

	it('sends a short note whole', () => {
		const prompt = buildUserPrompt(request('one\ntwo'), { maxInsights: 3, maxNoteChars: 1000 });
		expect(prompt).toContain('1: one\n2: two');
		expect(prompt).not.toContain('not sent');
		expect(exceedsNoteCap('one\ntwo', { maxNoteChars: 1000 })).toBe(false);
	});

	it('cuts an over-long note to the cursor section and recent edits, and says so', () => {
		const prompt = buildUserPrompt(request(long, 300, [20]), { maxInsights: 3, maxNoteChars: 3000 });
		expect(exceedsNoteCap(long, { maxNoteChars: 3000 })).toBe(true);
		expect(prompt).toContain('sentence number 301 ');
		expect(prompt).toContain('sentence number 21 ');
		expect(prompt).not.toContain('sentence number 150 ');
		expect(prompt).toContain('longer than the per-run limit');
		expect(prompt).toMatch(/lines \d+–\d+ not sent/);
		expect(prompt.length).toBeLessThan(3000 + 2000);
	});

	it('redacts unshared frontmatter in full and revise prompts', () => {
		const text = FRONTMATTER.join('\n');
		const full = buildUserPrompt(request(text), { maxInsights: 3 });
		expect(full).not.toContain('ACME');
		expect(full).not.toContain('Jane Private');
		expect(full).toContain('title: Draft');
		const revise = buildRevisePrompt({
			req: request(text), existing: [], staleIds: new Set(), driftedIds: new Set(), maxInsights: 3, maxDiffChars: 4000,
			hunks: [{ oldFrom: 3, oldTo: 3, newFrom: 3, newTo: 3, oldLines: ['author: X'], newLines: ['author: Jane Private'] }],
		}).text;
		expect(revise).not.toContain('Jane Private');
		const withPrevious = buildRevisePrompt({
			req: request(text), existing: [], staleIds: new Set(), driftedIds: new Set(), maxInsights: 3, maxDiffChars: 4000,
			previousText: text.replace('Jane Private', 'Old Secret'),
			hunks: [{ oldFrom: 3, oldTo: 3, newFrom: 3, newTo: 3, oldLines: ['author: Old Secret'], newLines: ['author: Jane Private'] }],
		}).text;
		expect(withPrevious).not.toContain('Old Secret');
		expect(withPrevious).not.toContain('Jane Private');
		expect(buildUserPrompt(request(text), { maxInsights: 3, fullFrontmatter: true })).toContain('ACME');
	});
});

function vaultApp(content: string, frontmatter?: Record<string, unknown>): App {
	const file = new TFile('other.md');
	return {
		vault: { getAbstractFileByPath: (p: string) => (p === 'other.md' ? file : null), cachedRead: async () => content },
		metadataCache: { getFileCache: () => ({ frontmatter }), resolvedLinks: {} },
	} as unknown as App;
}

describe('related-note tools', () => {
	it('read_note caps excerpts and reports the real last line', async () => {
		const content = Array.from({ length: 100 }, (_, i) => `row ${i + 1} ${'z'.repeat(30)}`).join('\n');
		const tool = readNote(vaultApp(content), undefined, { maxExcerptChars: 500, fullFrontmatter: false });
		const res = await tool.execute!({ path: 'other.md', from: 1, to: 100 }, { toolCallId: 't', messages: [] }) as { to: number; content: string; truncated?: boolean };
		expect(res.truncated).toBe(true);
		expect(res.content.length).toBeLessThanOrEqual(500);
		expect(res.to).toBe(res.content.split('\n').length);
	});

	it('read_note withholds unshared frontmatter', async () => {
		const tool = readNote(vaultApp(FRONTMATTER.join('\n')));
		const res = await tool.execute!({ path: 'other.md', from: 1, to: 60 }, { toolCallId: 't', messages: [] }) as { content: string };
		expect(res.content).not.toContain('ACME');
		expect(res.content).toContain('tags:');
	});

	it('get_note_metadata sends only title, tags and aliases by default', async () => {
		const fm = { title: 'T', tags: ['a'], aliases: ['b'], author: 'Jane', client: 'ACME' };
		const exec = (full: boolean) => getNoteMetadata(vaultApp('body', fm), () => [], undefined, full)
			.execute!({ path: 'other.md' }, { toolCallId: 't', messages: [] }) as Promise<{ frontmatter: unknown }>;
		expect((await exec(false)).frontmatter).toEqual({ title: 'T', tags: ['a'], aliases: ['b'] });
		expect((await exec(true)).frontmatter).toEqual(fm);
	});
});

describe('limit settings', () => {
	it('defaults and bounds', () => {
		expect(DEFAULT_SETTINGS.maxNoteChars).toBe(24000);
		expect(DEFAULT_SETTINGS.maxExcerptChars).toBe(4000);
		expect(DEFAULT_SETTINGS.sendFullFrontmatter).toBe(false);
		expect(normalizeSettings({ maxNoteChars: 10, maxExcerptChars: 10 ** 9, sendFullFrontmatter: 'yes' })).toMatchObject({
			maxNoteChars: 24000, maxExcerptChars: 4000, sendFullFrontmatter: false,
		});
		expect(normalizeSettings({ maxNoteChars: 50000, sendFullFrontmatter: true })).toMatchObject({ maxNoteChars: 50000, sendFullFrontmatter: true });
	});
});
