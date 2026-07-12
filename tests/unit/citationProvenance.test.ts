import { describe, it, expect } from 'vitest';
import { App, MarkdownView, TFile } from 'obsidian';
import {
	cleanInsights,
	cleanUpdates,
	extractObservedPaths,
} from '../../src/agent/AgentClient';
import { InsightsRunner } from '../../src/runner/InsightsRunner';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS, type InsightsSettings } from '../../src/settings';
import type { Insight } from '../../src/types';

/**
 * ADR-0004 runtime enforcement: a vault-note Source is valid only when its path
 * was returned by a successful vault-tool result in the same run. The prompts
 * already forbid invented paths; these tests pin the runtime filter that drops
 * them regardless of what the model emits.
 *
 * Three layers are covered:
 *   1. extractObservedPaths — which paths a successful tool result establishes.
 *   2. cleanInsights / cleanUpdates — full submits and revise adds/updates drop
 *      vault-note sources whose path was not observed this turn (current-note
 *      sources are never affected).
 *   3. commitFull — a commit-time TFile existence backstop that drops vault-note
 *      insights pointing at a file that does not exist (unresolved link targets,
 *      notes deleted mid-run), mirroring the check commitRevise already applies.
 */

const baseInsight = {
	category: 'connection' as const,
	title: 'Related note',
	body: 'This connects to another note.',
	confidence: 0.8,
};

function vaultSource(path: string, from = 1, to = 2) {
	return { kind: 'vault-note' as const, path, from, to };
}

function currentSource(from = 1, to = 1) {
	return { kind: 'current-note' as const, from, to };
}

describe('extractObservedPaths', () => {
	it('collects the top-level path from a read_note / get_note_metadata result', () => {
		const result = { ok: true, path: 'notes/a.md', from: 1, to: 5, content: '...' };
		expect(extractObservedPaths(result)).toEqual(['notes/a.md']);
	});

	it('collects hits[].path from a search_vault result', () => {
		const result = {
			ok: true,
			backend: 'lexical',
			hits: [
				{ path: 'notes/a.md', score: 1, from: 1, to: 2, snippet: 'x' },
				{ path: 'notes/b.md', score: 0.5, from: 3, to: 4, snippet: 'y' },
			],
		};
		expect(extractObservedPaths(result).sort()).toEqual(['notes/a.md', 'notes/b.md']);
	});

	it('collects notes[].path from find_notes_by_tag / list_recent_notes', () => {
		const result = { ok: true, tag: 'foo', notes: [{ path: 'n1.md' }, { path: 'n2.md' }] };
		expect(extractObservedPaths(result).sort()).toEqual(['n1.md', 'n2.md']);
	});

	it('collects path and backlinks[].path from list_backlinks', () => {
		const result = {
			ok: true,
			path: 'target.md',
			backlinks: [
				{ path: 'linker1.md', count: 2 },
				{ path: 'linker2.md', count: 1 },
			],
		};
		expect(extractObservedPaths(result).sort()).toEqual(['linker1.md', 'linker2.md', 'target.md']);
	});

	it('collects path and links[].target from list_outgoing_links', () => {
		// targets are collected unconditionally; commit-time TFile validation is the
		// backstop for unresolved targets (resolved: false).
		const result = {
			ok: true,
			path: 'src.md',
			links: [
				{ target: 'out1.md', display: 'a', kind: 'link', from: 1, to: 1, resolved: true },
				{ target: 'out2.md', display: 'b', kind: 'link', from: 2, to: 2, resolved: false },
			],
		};
		expect(extractObservedPaths(result).sort()).toEqual(['out1.md', 'out2.md', 'src.md']);
	});

	it('returns nothing for a failed (ok:false) result', () => {
		// Failed tool results establish no provenance, even if they echo a path.
		const result = { ok: false, error: 'Not a file: missing.md', path: 'missing.md' };
		expect(extractObservedPaths(result)).toEqual([]);
	});

	it('returns nothing for a result with no ok field', () => {
		// A result lacking an explicit ok flag is not a confirmed success, so it
		// establishes no provenance even if it carries a path.
		const result = { path: 'unflagged.md' };
		expect(extractObservedPaths(result)).toEqual([]);
	});

	it('returns nothing for submit/revise result shapes (no grounded paths)', () => {
		expect(extractObservedPaths({ ok: true, accepted: 3, rejected: 1 })).toEqual([]);
		expect(extractObservedPaths({ ok: true, dropped: 1, updated: 2, added: 0 })).toEqual([]);
	});

	it('dedupes repeated paths across shapes', () => {
		const result = { ok: true, path: 'dup.md', backlinks: [{ path: 'dup.md' }] };
		expect(extractObservedPaths(result)).toEqual(['dup.md']);
	});

	it('ignores non-object entries and non-string path values', () => {
		const result = {
			ok: true,
			path: 42,
			hits: [{ path: null }, { path: 'ok.md' }, 'not-an-object'],
		};
		expect(extractObservedPaths(result)).toEqual(['ok.md']);
	});
});

describe('cleanInsights provenance (ADR-0004)', () => {
	it('accepts current-note insights regardless of provenance', () => {
		// Nothing was observed this turn, but current-note sources are anchored to
		// the active note, not the vault, so they are unaffected.
		const provenance = new Set<string>();
		const result = cleanInsights([{ ...baseInsight, source: currentSource() }], provenance);
		expect(result).toHaveLength(1);
		expect(result[0]!.source.kind).toBe('current-note');
	});

	it('rejects a vault-note insight whose path was not observed this turn', () => {
		const provenance = new Set<string>(['notes/seen.md']);
		const result = cleanInsights(
			[{ ...baseInsight, source: vaultSource('notes/invented.md') }],
			provenance,
		);
		expect(result).toHaveLength(0);
	});

	it('accepts a vault-note insight whose path was observed this turn', () => {
		const provenance = new Set<string>(['notes/seen.md']);
		const result = cleanInsights(
			[{ ...baseInsight, source: vaultSource('notes/seen.md') }],
			provenance,
		);
		expect(result).toHaveLength(1);
		expect(result[0]!.source).toMatchObject({ kind: 'vault-note', path: 'notes/seen.md' });
	});

	it('keeps current-note and observed vault-note insights while dropping unobserved ones', () => {
		const provenance = new Set<string>(['notes/seen.md']);
		const result = cleanInsights(
			[
				{ ...baseInsight, title: 'current', source: currentSource() },
				{ ...baseInsight, title: 'seen', source: vaultSource('notes/seen.md') },
				{ ...baseInsight, title: 'invented', source: vaultSource('notes/invented.md') },
			],
			provenance,
		);
		expect(result.map((i) => i.title)).toEqual(['current', 'seen']);
	});

	it('accepts vault-note insights when no provenance set is provided (backward compatible)', () => {
		// Existing callers/tests pass no provenance; behavior is unchanged.
		const result = cleanInsights([{ ...baseInsight, source: vaultSource('notes/any.md') }]);
		expect(result).toHaveLength(1);
	});
});

describe('cleanUpdates provenance (ADR-0004)', () => {
	it('keeps an update without a source (preserves the existing source)', () => {
		const provenance = new Set<string>();
		const result = cleanUpdates([{ id: 'i1', title: 'new title' }], provenance);
		expect(result).toHaveLength(1);
		expect(result[0]!.source).toBeUndefined();
	});

	it('keeps an update with a current-note source', () => {
		const provenance = new Set<string>();
		const result = cleanUpdates([{ id: 'i1', source: currentSource() }], provenance);
		expect(result).toHaveLength(1);
	});

	it('keeps an update with an explicit vault-note source whose path was observed', () => {
		const provenance = new Set<string>(['notes/seen.md']);
		const result = cleanUpdates(
			[{ id: 'i1', source: vaultSource('notes/seen.md') }],
			provenance,
		);
		expect(result).toHaveLength(1);
	});

	it('drops an update with an explicit vault-note source whose path was not observed', () => {
		const provenance = new Set<string>(['notes/seen.md']);
		const result = cleanUpdates(
			[{ id: 'i1', source: vaultSource('notes/invented.md') }],
			provenance,
		);
		expect(result).toHaveLength(0);
	});

	it('drops malformed update ops', () => {
		const result = cleanUpdates([{ no_id: true }], new Set());
		expect(result).toHaveLength(0);
	});
});

/**
 * commitFull is reached via an internals cast, like the cooldown tests reach it.
 * The TFile existence check is independent of provenance: it drops any vault-note
 * insight whose path is not a real file at commit time.
 */
interface MockWorkspace {
	setActiveView(view: MarkdownView | null): void;
}

/**
 * The shared obsidian mock's `Vault` exposes a test-only `setFile` that the real
 * Obsidian `Vault` type does not. Reach it through a structural cast so the
 * type-aware linter (which sees the real types) stays happy.
 */
interface MockVault {
	setFile(path: string, content: string, size?: number, mtime?: number): TFile;
}

interface RunnerInternals {
	commitFull(runCtx: unknown, insights: unknown[], settings: InsightsSettings): boolean;
}

function seedVaultFile(app: App, path: string, content = 'content'): void {
	(app.vault as unknown as MockVault).setFile(path, content);
}

function makeMarkdownView(path: string, text = 'irrelevant'): MarkdownView {
	const view = new MarkdownView();
	view.file = new TFile(path);
	view.editor.getValue = () => text;
	return view;
}

function makeRunCtx(notePath: string): unknown {
	return {
		startedAt: 0,
		notePath,
		textAtStart: 'irrelevant',
		signal: new AbortController().signal,
		mode: 'full',
		committed: false,
		skippedReason: null,
	};
}

function vaultInsight(id: string, path: string, confidence = 0.8): Insight {
	return {
		id,
		category: 'connection',
		title: id,
		body: `points at ${path}`,
		source: { kind: 'vault-note', path, from: 1, to: 1 },
		confidence,
		originalAnchorText: '',
		currentAnchorText: '',
		anchorDriftScore: 0,
		stale: false,
		createdAt: 0,
		lastTouchedAt: 0,
	};
}

function currentInsight(id: string, confidence = 0.9): Insight {
	return {
		id,
		category: 'improvement',
		title: id,
		body: 'current-note insight',
		source: { kind: 'current-note', from: 1, to: 1 },
		confidence,
		originalAnchorText: '',
		currentAnchorText: '',
		anchorDriftScore: 0,
		stale: false,
		createdAt: 0,
		lastTouchedAt: 0,
	};
}

describe('commitFull vault-note TFile validation (ADR-0004 backstop)', () => {
	it('keeps vault-note insights whose path is an existing TFile and drops missing paths', () => {
		const app = new App();
		seedVaultFile(app, 'vault/real.md', 'real content');
		const store = new InsightsStore();
		const runner = new InsightsRunner({
			app,
			store,
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(makeMarkdownView('active.md'));

		const ok = (runner as unknown as RunnerInternals).commitFull(
			makeRunCtx('active.md'),
			[vaultInsight('real', 'vault/real.md'), vaultInsight('fake', 'vault/missing.md', 0.5)],
			DEFAULT_SETTINGS,
		);

		expect(ok).toBe(true);
		expect(store.getState().insights.map((i) => i.id)).toEqual(['real']);
	});

	it('keeps current-note insights alongside valid vault-note ones', () => {
		// current-note sources never trigger a TFile lookup, so they survive even
		// when a sibling vault-note insight is dropped for a missing path.
		const app = new App();
		seedVaultFile(app, 'vault/real.md', 'real content');
		const store = new InsightsStore();
		const runner = new InsightsRunner({
			app,
			store,
			getSettings: () => DEFAULT_SETTINGS,
		});
		const ws = app.workspace as unknown as MockWorkspace;
		ws.setActiveView(makeMarkdownView('active.md'));

		const ok = (runner as unknown as RunnerInternals).commitFull(
			makeRunCtx('active.md'),
			[currentInsight('cur'), vaultInsight('real', 'vault/real.md')],
			DEFAULT_SETTINGS,
		);

		expect(ok).toBe(true);
		expect(store.getState().insights.map((i) => i.id).sort()).toEqual(['cur', 'real']);
	});
});
