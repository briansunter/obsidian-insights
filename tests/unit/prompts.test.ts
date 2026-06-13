import { describe, it, expect } from 'vitest';
import {
	buildUserPrompt,
	buildRevisePrompt,
	type ReviseContext,
} from '../../src/agent/prompts';
import type { RunRequest, Insight } from '../../src/types';

function makeRequest(overrides: Partial<RunRequest> = {}): RunRequest {
	return {
		notePath: 'notes/test.md',
		noteText: 'Line one\nLine two\nLine three',
		cursorLine: 1,
		guidance: '',
		enabledCategories: ['improvement', 'next-idea'],
		...overrides,
	};
}

function makeInsight(id: string, overrides: Partial<Insight> = {}): Insight {
	return {
		id,
		category: 'improvement',
		title: 'Test Insight',
		body: 'Test body',
		source: { kind: 'current-note', from: 1, to: 2 },
		confidence: 0.8,
		originalAnchorText: 'Line one',
		currentAnchorText: 'Line one',
		anchorDriftScore: 0,
		stale: false,
		createdAt: 1000,
		lastTouchedAt: 1000,
		...overrides,
	};
}

describe('buildUserPrompt', () => {
	it('includes the note path', () => {
		const prompt = buildUserPrompt(makeRequest(), { maxInsights: 5 });
		expect(prompt).toContain('notes/test.md');
	});

	it('includes the cursor line (1-indexed)', () => {
		const prompt = buildUserPrompt(makeRequest({ cursorLine: 2 }), { maxInsights: 5 });
		expect(prompt).toContain('line 3');
	});

	it('includes enabled categories', () => {
		const prompt = buildUserPrompt(makeRequest({ enabledCategories: ['connection', 'reference'] }), { maxInsights: 5 });
		expect(prompt).toContain('connection');
		expect(prompt).toContain('reference');
	});

	it('includes maxInsights limit', () => {
		const prompt = buildUserPrompt(makeRequest(), { maxInsights: 7 });
		expect(prompt).toContain('7');
	});

	it('includes numbered note text', () => {
		const prompt = buildUserPrompt(makeRequest(), { maxInsights: 5 });
		expect(prompt).toContain('1: Line one');
		expect(prompt).toContain('2: Line two');
	});

	it('pads line numbers to consistent width', () => {
		const lines = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n');
		const prompt = buildUserPrompt(makeRequest({ noteText: lines }), { maxInsights: 5 });
		expect(prompt).toContain('01: line 1');
		expect(prompt).toContain('10: line 10');
	});

	it('does not include guidance section when guidance is empty', () => {
		const prompt = buildUserPrompt(makeRequest({ guidance: '' }), { maxInsights: 5 });
		expect(prompt).not.toContain('User guidance');
	});

	it('includes guidance when provided', () => {
		const prompt = buildUserPrompt(makeRequest({ guidance: 'Focus on clarity' }), { maxInsights: 5 });
		expect(prompt).toContain('User guidance');
		expect(prompt).toContain('Focus on clarity');
	});

	it('trims whitespace-only guidance (treats as empty)', () => {
		const prompt = buildUserPrompt(makeRequest({ guidance: '   ' }), { maxInsights: 5 });
		expect(prompt).not.toContain('User guidance');
	});

	it('wraps note in code block', () => {
		const prompt = buildUserPrompt(makeRequest(), { maxInsights: 5 });
		expect(prompt).toContain('```');
	});

	it('includes category targets when provided', () => {
		const prompt = buildUserPrompt(
			makeRequest({ enabledCategories: ['improvement', 'next-idea'] }),
			{ maxInsights: 5, categoryTargets: { improvement: 2, 'next-idea': 1, connection: 0, 'counter-argument': 0, reference: 0, custom: 0 } },
		);
		expect(prompt).toContain('Category targets:');
		expect(prompt).toContain('improvement: 2');
		expect(prompt).toContain('next-idea: 1');
		expect(prompt).toContain('total capped at 5');
	});

	it('omits category targets line when not provided', () => {
		const prompt = buildUserPrompt(makeRequest(), { maxInsights: 5 });
		expect(prompt).not.toContain('Category targets:');
	});

	it('omits category targets line when all targets are zero', () => {
		const prompt = buildUserPrompt(
			makeRequest({ enabledCategories: ['improvement'] }),
			{ maxInsights: 5, categoryTargets: { improvement: 0, 'next-idea': 0, connection: 0, 'counter-argument': 0, reference: 0, custom: 0 } },
		);
		expect(prompt).not.toContain('Category targets:');
	});

	it('excludes disabled categories from targets even when they have non-zero targets', () => {
		const prompt = buildUserPrompt(
			makeRequest({ enabledCategories: ['improvement'] }),
			{ maxInsights: 5, categoryTargets: { improvement: 2, 'next-idea': 3, connection: 0, 'counter-argument': 0, reference: 0, custom: 0 } },
		);
		// next-idea is not in enabledCategories, so it should not appear in the targets line
		expect(prompt).toContain('improvement: 2');
		expect(prompt).not.toContain('next-idea');
	});
});

describe('buildRevisePrompt', () => {
	function makeCtx(overrides: Partial<ReviseContext> = {}): ReviseContext {
		return {
			req: makeRequest(),
			existing: [],
			hunks: [],
			staleIds: new Set(),
			driftedIds: new Set(),
			maxInsights: 6,
			maxDiffChars: 4000,
			...overrides,
		};
	}

	it('includes note path', () => {
		const { text } = buildRevisePrompt(makeCtx());
		expect(text).toContain('notes/test.md');
	});

	it('includes existing insight count', () => {
		const existing = [makeInsight('a'), makeInsight('b')];
		const { text } = buildRevisePrompt(makeCtx({ existing }));
		expect(text).toContain('2');
	});

	it('includes enabled categories', () => {
		const { text } = buildRevisePrompt(makeCtx());
		expect(text).toContain('improvement');
		expect(text).toContain('next-idea');
	});

	it('includes existing insight digest', () => {
		const existing = [makeInsight('abc-123', { title: 'My Insight', category: 'connection' })];
		const { text } = buildRevisePrompt(makeCtx({ existing }));
		expect(text).toContain('My Insight');
		expect(text).toContain('connection');
	});

	it('marks stale insights in the digest', () => {
		const insight = makeInsight('stale-id-001');
		const { text } = buildRevisePrompt(makeCtx({
			existing: [insight],
			staleIds: new Set(['stale-id-001']),
		}));
		expect(text).toContain('stale');
	});

	it('marks drifted insights in the digest', () => {
		const insight = makeInsight('drift-id-001', { anchorDriftScore: 0.45 });
		const { text } = buildRevisePrompt(makeCtx({
			existing: [insight],
			driftedIds: new Set(['drift-id-001']),
		}));
		expect(text).toContain('drift=');
	});

	it('lists stale anchor ids section', () => {
		const insight = makeInsight('stale-id-001');
		const { text } = buildRevisePrompt(makeCtx({
			existing: [insight],
			staleIds: new Set(['stale-id-001']),
		}));
		expect(text).toContain('Stale anchors');
	});

	it('lists drifted anchor ids section', () => {
		const insight = makeInsight('drift-id-001');
		const { text } = buildRevisePrompt(makeCtx({
			existing: [insight],
			driftedIds: new Set(['drift-id-001']),
		}));
		expect(text).toContain('Drifted anchors');
	});

	it('includes guidance when provided', () => {
		const { text } = buildRevisePrompt(makeCtx({
			req: makeRequest({ guidance: 'Be concise' }),
		}));
		expect(text).toContain('Be concise');
	});

	it('returns truncatedHunks count', () => {
		const result = buildRevisePrompt(makeCtx({ maxDiffChars: 0 }));
		expect(typeof result.truncatedHunks).toBe('number');
	});

	it('formats vault-note source in digest correctly', () => {
		const vaultInsight = makeInsight('vault-id-001', {
			source: { kind: 'vault-note', path: 'notes/other.md', from: 5, to: 10 },
		});
		const { text } = buildRevisePrompt(makeCtx({ existing: [vaultInsight] }));
		expect(text).toContain('notes/other.md');
	});

	it('does not include stale/drifted sections when sets are empty', () => {
		const { text } = buildRevisePrompt(makeCtx());
		expect(text).not.toContain('Stale anchors');
		expect(text).not.toContain('Drifted anchors');
	});

	it('shows (no hunks) when hunks array is empty', () => {
		const { text } = buildRevisePrompt(makeCtx({ hunks: [] }));
		expect(text).toContain('(no hunks)');
	});
});

