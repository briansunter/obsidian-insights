import { Plugin, WorkspaceLeaf } from 'obsidian';
import {
	DEFAULT_SETTINGS,
	InsightsSettingTab,
	type InsightsSettings,
} from './settings';
import { InsightsStore } from './runner/InsightsStore';
import { InsightsRunner } from './runner/InsightsRunner';
import { EditorWatcher } from './runner/EditorWatcher';
import { INSIGHTS_VIEW_TYPE, InsightsView } from './ui/InsightsView';

export default class InsightsPlugin extends Plugin {
	settings!: InsightsSettings;
	store!: InsightsStore;
	runner!: InsightsRunner;
	watcher!: EditorWatcher;

	async onload(): Promise<void> {
		await this.loadSettings();

		this.store = new InsightsStore();
		this.runner = new InsightsRunner({
			app: this.app,
			store: this.store,
			getSettings: () => this.settings,
		});

		this.watcher = new EditorWatcher({
			app: this.app,
			getSettings: () => this.settings,
			onTrigger: (reason) => {
				if (reason === 'leaf-change') {
					return;
				}
				void this.runner.run({ reason });
			},
		});

		this.registerView(
			INSIGHTS_VIEW_TYPE,
			(leaf: WorkspaceLeaf) =>
				new InsightsView(leaf, {
					store: this.store,
					runner: this.runner,
					getSettings: () => this.settings,
					saveSettings: () => this.saveSettings(),
				}),
		);

		this.addRibbonIcon('lightbulb', 'Open Insights sidebar', () => {
			void this.activateView();
		});

		this.addCommand({
			id: 'open-sidebar',
			name: 'Open sidebar',
			callback: () => {
				void this.activateView();
			},
		});

		this.addCommand({
			id: 'regenerate-active-note',
			name: 'Regenerate for active note',
			callback: () => {
				void this.runner.run({ force: true, reason: 'manual' });
			},
		});

		this.addSettingTab(new InsightsSettingTab(this.app, this));

		this.app.workspace.onLayoutReady(() => {
			this.watcher.start();
		});

		this.register(() => this.watcher.stop());
		this.register(() => this.runner.abort());
	}

	onunload(): void {
		// View detach handled by Obsidian when plugin is disabled
	}

	async loadSettings(): Promise<void> {
		const raw = (await this.loadData()) as Partial<InsightsSettings> | null;
		this.settings = {
			...DEFAULT_SETTINGS,
			...(raw ?? {}),
			enabledCategories: {
				...DEFAULT_SETTINGS.enabledCategories,
				...(raw?.enabledCategories ?? {}),
			},
		};
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	rebuildDebounce(): void {
		this.watcher?.rebuildDebounce();
	}

	resetSearchBackend(): void {
		this.runner?.resetSearchBackend();
	}

	private async activateView(): Promise<void> {
		const { workspace } = this.app;
		const existing = workspace.getLeavesOfType(INSIGHTS_VIEW_TYPE);
		if (existing.length > 0) {
			await workspace.revealLeaf(existing[0]!);
			return;
		}
		const leaf = workspace.getRightLeaf(false);
		if (!leaf) return;
		await leaf.setViewState({ type: INSIGHTS_VIEW_TYPE, active: true });
		await workspace.revealLeaf(leaf);
	}
}
