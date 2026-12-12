// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { App, MarkdownView, TFile } from 'obsidian';
import InsightsPlugin from '../../src/main';
import type { Insight } from '../../src/types';

/**
 * Automatic reviews after an edit: an automatic failure must not be silent when
 * the sidebar is closed (but must not repeat for every skipped trigger), and a
 * purely local re-anchor must not pop the sidebar open.
 */
const notices = vi.hoisted(() => [] as string[]);
vi.mock('obsidian', async (importOriginal) => {
	const actual = await importOriginal<typeof import('obsidian')>();
	class Notice {
		constructor(message: string) {
			notices.push(message);
		}
	}
	return { ...actual, Notice };
});

interface Surface {
	app: App;
	loadData: () => Promise<unknown>;
	addRibbonIcon: () => void;
	addCommand: () => void;
	addSettingTab: () => void;
	registerView: () => void;
	reviewEdit(): Promise<void>;
}

const insight: Insight = {
	id: 'i1', category: 'improvement', title: 't', body: 'b',
	source: { kind: 'current-note', from: 1, to: 1 }, confidence: 0.9,
	originalAnchorText: 'a', currentAnchorText: 'a', anchorDriftScore: 0, stale: false,
	createdAt: 1, lastTouchedAt: 1,
};

async function makePlugin() {
	const app = new App();
	const plugin = new InsightsPlugin(app, { id: 'insights' } as never);
	const s = plugin as unknown as Surface;
	s.app = app;
	s.loadData = async () => ({ apiKey: 'k' });
	s.addRibbonIcon = () => {};
	s.addCommand = () => {};
	s.addSettingTab = () => {};
	s.registerView = () => {};
	await plugin.onload();
	const view = new MarkdownView();
	view.file = new TFile('note.md');
	(app.workspace as unknown as { setActiveView(v: MarkdownView): void }).setActiveView(view);
	const rightLeaf = vi.spyOn(app.workspace, 'getRightLeaf');
	return { plugin, s, rightLeaf };
}

describe('reviewEdit', () => {
	beforeEach(() => {
		notices.length = 0;
	});

	it('shows one notice for a new automatic failure while the sidebar is closed', async () => {
		const { plugin, s } = await makePlugin();
		vi.spyOn(plugin.runner, 'run').mockImplementation(async () => {
			plugin.store.clearForNote('note.md');
			plugin.store.failRun('401 Unauthorized');
		});
		await s.reviewEdit();
		expect(notices).toEqual(['Insights: 401 Unauthorized']);

		// A skipped (backed-off) trigger leaves the same error in place: no repeat.
		vi.spyOn(plugin.runner, 'run').mockResolvedValue();
		await s.reviewEdit();
		expect(notices).toHaveLength(1);
	});

	it('does not open the sidebar for a re-anchor-only pass', async () => {
		const { plugin, s, rightLeaf } = await makePlugin();
		vi.spyOn(plugin.runner, 'run').mockImplementation(async () => {
			plugin.store.clearForNote('note.md');
			plugin.store.startRun('note.md', 'm', 'reanchor-only');
			plugin.store.replaceInsights([insight], 'note.md', 'm', 'reanchor-only');
			plugin.store.finishRun('reanchor-only');
		});
		await s.reviewEdit();
		expect(rightLeaf).not.toHaveBeenCalled();
	});

	it('opens the sidebar for new model feedback', async () => {
		const { plugin, s, rightLeaf } = await makePlugin();
		vi.spyOn(plugin.runner, 'run').mockImplementation(async () => {
			plugin.store.clearForNote('note.md');
			plugin.store.startRun('note.md', 'm', 'full');
			plugin.store.replaceInsights([insight], 'note.md', 'm', 'full');
			plugin.store.finishRun('full');
		});
		await s.reviewEdit();
		expect(rightLeaf).toHaveBeenCalled();
	});

	it('surfaces one outcome once when two coalesced reviews observe it', async () => {
		const { plugin, s, rightLeaf } = await makePlugin();
		let release!: () => void;
		const gate = new Promise<void>((resolve) => { release = resolve; });
		vi.spyOn(plugin.runner, 'run').mockImplementation(async () => {
			await gate;
			if (plugin.store.getState().status.kind === 'error') return;
			plugin.store.clearForNote('note.md');
			plugin.store.failRun('429 Too Many Requests');
		});
		plugin.store.clearForNote('note.md');
		plugin.store.startRun('note.md', 'm', 'full');
		const a = s.reviewEdit();
		const b = s.reviewEdit();
		release();
		await Promise.all([a, b]);
		expect(notices).toEqual(['Insights: 429 Too Many Requests']);
		expect(rightLeaf).not.toHaveBeenCalled();
	});
});
