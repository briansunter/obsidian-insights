import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { App, ItemView, MarkdownView, TFile, WorkspaceLeaf } from 'obsidian';
import { EditorWatcher } from '../../src/runner/EditorWatcher';
import { DEFAULT_SETTINGS, type InsightsSettings } from '../../src/settings';

/**
 * Regression coverage for EditorWatcher.bindLeaf()'s null / non-Markdown
 * branch.
 *
 * bindLeaf() used to `return` immediately for a leaf with no MarkdownView/file,
 * leaving lastNotePath pinned to the previous note. The return trip
 * A -> non-Markdown -> A was then wrongly suppressed (path === lastNotePath),
 * so the runner never reloaded / re-anchored note A on the way back.
 *
 * The fix resets lastNotePath / lastHash / lastContent and cancels the pending
 * edit debounce in that branch, without triggering. These tests drive the real
 * active-leaf-change and editor-change handlers through the mock workspace
 * event harness — they observe onTrigger behavior, they do not re-derive the
 * hash / delta helpers.
 */
type Reason = 'edit' | 'leaf-change' | 'manual';

interface Harness {
	app: App;
	watcher: EditorWatcher;
	reasons: Reason[];
}

/**
 * The mock Workspace exposes test hooks (emit, setActiveView) that the real
 * obsidian Workspace type does not. Type-aware lint resolves `obsidian` to the
 * real package, so each call site casts `app.workspace` to this interface.
 */
interface MockWorkspace {
	emit(event: string, ...args: unknown[]): void;
	setActiveView(view: MarkdownView | null): void;
}

function makeHarness(settings: InsightsSettings = { ...DEFAULT_SETTINGS, autoRun: true }): Harness {
	const app = new App();
	const reasons: Reason[] = [];
	const watcher = new EditorWatcher({
		app,
		getSettings: () => settings,
		onTrigger: (reason) => {
			reasons.push(reason);
		},
	});
	watcher.start();
	return { app, watcher, reasons };
}

function markdownLeaf(path: string): WorkspaceLeaf {
	const view = new MarkdownView();
	view.file = new TFile(path);
	const leaf = new WorkspaceLeaf();
	leaf.view = view;
	return leaf;
}

/**
 * A concrete, non-Markdown view (graph / canvas / sidebar). The real ItemView
 * is abstract, so this subclass implements View's two abstract members; it is
 * intentionally NOT a MarkdownView so bindLeaf() treats it as a null path.
 */
class NonMarkdownView extends ItemView {
	getViewType(): string {
		return 'graph';
	}
	getDisplayText(): string {
		return 'Graph view';
	}
}

/** A leaf whose view is not a MarkdownView (sidebar / canvas / graph). */
function nonMarkdownLeaf(): WorkspaceLeaf {
	const leaf = new WorkspaceLeaf();
	leaf.view = new NonMarkdownView(leaf);
	return leaf;
}

function makeMarkdownView(path: string, text: string): MarkdownView {
	const view = new MarkdownView();
	view.file = new TFile(path);
	view.editor.getValue = () => text;
	return view;
}

describe('EditorWatcher active-leaf-change', () => {
	let harness: Harness;

	beforeEach(() => {
		harness = makeHarness();
	});

	afterEach(() => {
		harness.watcher.stop();
	});

	it('triggers once for a direct A -> B note switch', () => {
		const ws = harness.app.workspace as unknown as MockWorkspace;

		// Open A: null -> a is a leaf change.
		ws.emit('active-leaf-change', markdownLeaf('a.md'));
		expect(harness.reasons).toEqual(['leaf-change']);

		// Switch to B: a -> b is exactly one more leaf change.
		ws.emit('active-leaf-change', markdownLeaf('b.md'));
		expect(harness.reasons).toEqual(['leaf-change', 'leaf-change']);
	});

	it('suppresses a repeated A -> A leaf change', () => {
		const ws = harness.app.workspace as unknown as MockWorkspace;

		ws.emit('active-leaf-change', markdownLeaf('a.md'));
		expect(harness.reasons).toHaveLength(1);

		// Same note re-activated: path === lastNotePath, so it is suppressed.
		ws.emit('active-leaf-change', markdownLeaf('a.md'));
		expect(harness.reasons).toEqual(['leaf-change']);
	});

	it('triggers once when returning A -> non-Markdown -> A', () => {
		const ws = harness.app.workspace as unknown as MockWorkspace;

		// Open A: leaf change.
		ws.emit('active-leaf-change', markdownLeaf('a.md'));
		expect(harness.reasons).toEqual(['leaf-change']);

		// Detour to a non-Markdown leaf: resets the baseline, must NOT trigger.
		// This is the step the old code skipped, pinning lastNotePath to 'a.md'.
		ws.emit('active-leaf-change', nonMarkdownLeaf());
		expect(harness.reasons).toEqual(['leaf-change']);

		// Returning to A is a leaf change again because lastNotePath was cleared.
		ws.emit('active-leaf-change', markdownLeaf('a.md'));
		expect(harness.reasons).toEqual(['leaf-change', 'leaf-change']);
	});

	it('does not trigger and does not throw when the active leaf is null', () => {
		const ws = harness.app.workspace as unknown as MockWorkspace;

		ws.emit('active-leaf-change', markdownLeaf('a.md'));
		expect(harness.reasons).toEqual(['leaf-change']);

		// null leaf (no leaf at all) takes the same null branch as a non-Markdown
		// view: reset baseline, no trigger.
		ws.emit('active-leaf-change', null);
		expect(harness.reasons).toEqual(['leaf-change']);

		// Returning to A still reports the change.
		ws.emit('active-leaf-change', markdownLeaf('a.md'));
		expect(harness.reasons).toEqual(['leaf-change', 'leaf-change']);
	});
});

describe('EditorWatcher cancels a pending edit on a non-Markdown leaf', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('drops a scheduled edit debounce when focus leaves for a non-note leaf', () => {
		// Keep the debounce window short and explicit for the fake clock.
		const settings: InsightsSettings = { ...DEFAULT_SETTINGS, autoRun: true, debounceMs: 1000 };
		const harness = makeHarness(settings);
		const ws = harness.app.workspace as unknown as MockWorkspace;

		// Long enough to clear minNoteChars (40) and the first-edit minDelta (120).
		const view = makeMarkdownView('a.md', 'x'.repeat(150));
		ws.setActiveView(view);

		// editor-change schedules a debounced 'edit' trigger (not fired yet).
		ws.emit('editor-change', {}, { file: view.file });
		expect(harness.reasons).toEqual(['leaf-change']);

		// Leaving for a non-Markdown leaf cancels the pending debounce and must
		// not itself trigger.
		ws.emit('active-leaf-change', nonMarkdownLeaf());
		expect(harness.reasons).toEqual(['leaf-change']);

		// Past the debounce window: the cancelled edit never fires.
		vi.advanceTimersByTime(settings.debounceMs + 1);
		expect(harness.reasons).toEqual(['leaf-change']);

		harness.watcher.stop();
	});
});

describe('EditorWatcher start() is idempotent', () => {
	it('registers each workspace listener exactly once no matter how many times start() is called', () => {
		const app = new App();
		const watcher = new EditorWatcher({
			app,
			getSettings: () => DEFAULT_SETTINGS,
			onTrigger: () => {},
		});
		const ws = app.workspace as unknown as MockWorkspace;
		const onSpy = vi.spyOn(ws, 'on');

		// Track edits, leaf switches, and files opened in an existing leaf.
		watcher.start();
		expect(onSpy).toHaveBeenCalledTimes(3);

		// Redundant start() calls must NOT stack additional listeners.
		watcher.start();
		watcher.start();
		expect(onSpy).toHaveBeenCalledTimes(3);

		// After a stop(), start() may re-arm both listeners once more.
		watcher.stop();
		watcher.start();
		expect(onSpy).toHaveBeenCalledTimes(6);

		watcher.stop();
	});

	it('still reports one trigger per event after redundant start() calls', () => {
		// NOTE: a trigger-count assertion alone cannot catch duplicate listeners.
		// Both copies of a handler share this.lastNotePath / this.lastHash, so
		// within a single emit the second copy sees the state written by the
		// first and self-suppresses. The registration-count test above is the
		// real guard for idempotency; this test pins the observable runtime
		// behavior as a complement.
		const harness = makeHarness();
		const ws = harness.app.workspace as unknown as MockWorkspace;

		harness.watcher.start();
		harness.watcher.start();

		ws.emit('active-leaf-change', markdownLeaf('a.md'));
		expect(harness.reasons).toEqual(['leaf-change']);

		harness.watcher.stop();
	});
});

describe('EditorWatcher stop()/start() resets the note baseline', () => {
	let harness: Harness;

	beforeEach(() => {
		harness = makeHarness();
	});

	afterEach(() => {
		harness.watcher.stop();
	});

	it('reports the same note as a fresh leaf change after a stop/start cycle', () => {
		const ws = harness.app.workspace as unknown as MockWorkspace;

		// Open A: leaf change.
		ws.emit('active-leaf-change', markdownLeaf('a.md'));
		expect(harness.reasons).toEqual(['leaf-change']);

		// Full teardown + restart. stop() must clear lastNotePath so the
		// reactivation of the *same* note is not suppressed as a duplicate.
		harness.watcher.stop();
		harness.watcher.start();

		// Same note A is reported again because the baseline was cleared.
		ws.emit('active-leaf-change', markdownLeaf('a.md'));
		expect(harness.reasons).toEqual(['leaf-change', 'leaf-change']);
	});

	it('is safe to call stop() repeatedly', () => {
		// stop() must be a no-op-safe reset: multiple calls neither throw nor
		// leave dangling state that breaks a later start().
		const ws = harness.app.workspace as unknown as MockWorkspace;

		ws.emit('active-leaf-change', markdownLeaf('a.md'));
		expect(harness.reasons).toEqual(['leaf-change']);

		harness.watcher.stop();
		harness.watcher.stop();

		harness.watcher.start();
		ws.emit('active-leaf-change', markdownLeaf('a.md'));
		expect(harness.reasons).toEqual(['leaf-change', 'leaf-change']);
	});

	it('waits for typing to stop and ignores edits from another pane', () => {
		vi.useFakeTimers();
		try {
			const ws = harness.app.workspace as unknown as MockWorkspace;
			const view = makeMarkdownView('a.md', 'x'.repeat(150));
			ws.setActiveView(view);
			ws.emit('editor-change', {}, { file: new TFile('other.md') });
			vi.advanceTimersByTime(DEFAULT_SETTINGS.debounceMs);
			expect(harness.reasons).toEqual([]);
			ws.emit('editor-change', {}, { file: view.file });
			vi.advanceTimersByTime(DEFAULT_SETTINGS.debounceMs - 1);
			view.editor.getValue = () => 'x'.repeat(151);
			ws.emit('editor-change', {}, { file: view.file });
			vi.advanceTimersByTime(1);
			expect(harness.reasons).toEqual(['leaf-change']);
			vi.advanceTimersByTime(DEFAULT_SETTINGS.debounceMs);
			expect(harness.reasons).toEqual(['leaf-change', 'edit']);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('EditorWatcher minDelta across a sidebar detour', () => {
	it('keeps the edit baseline when focus visits a non-Markdown leaf and returns', () => {
		vi.useFakeTimers();
		const settings: InsightsSettings = { ...DEFAULT_SETTINGS, autoRun: true, debounceMs: 1000 };
		const harness = makeHarness(settings);
		try {
			const ws = harness.app.workspace as unknown as MockWorkspace;
			let text = 'x'.repeat(150);
			const view = makeMarkdownView('a.md', text);
			view.editor.getValue = () => text;
			ws.setActiveView(view);

			// First edit after opening the note reviews it and records the baseline.
			ws.emit('editor-change', {}, { file: view.file });
			vi.advanceTimersByTime(settings.debounceMs);
			expect(harness.reasons).toEqual(['leaf-change', 'edit']);

			// Click into the sidebar, come back to the same note, type one character.
			ws.emit('active-leaf-change', nonMarkdownLeaf());
			const leaf = new WorkspaceLeaf();
			leaf.view = view;
			ws.emit('active-leaf-change', leaf);
			text += 'y';
			ws.emit('editor-change', {}, { file: view.file });
			vi.advanceTimersByTime(settings.debounceMs);
			// The return trip reloads the note, but one character is below minDelta.
			expect(harness.reasons).toEqual(['leaf-change', 'edit', 'leaf-change']);
		} finally {
			harness.watcher.stop();
			vi.useRealTimers();
		}
	});
});
