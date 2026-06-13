import { Notice, Plugin, type FileSystemAdapter, type WorkspaceLeaf } from 'obsidian';
import {
	DEFAULT_SETTINGS,
	InsightsSettingTab,
	type InsightsSettings,
} from './settings';
import { InsightsStore } from './runner/InsightsStore';
import { InsightsRunner } from './runner/InsightsRunner';
import { EditorWatcher } from './runner/EditorWatcher';
import { INSIGHTS_VIEW_TYPE, InsightsView } from './ui/InsightsView';
import { qmdQuery, QmdNotInstalledError } from './util/spawnQmd';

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
					this.runner.loadForActiveNote();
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

		this.addCommand({
			id: 'toggle-pause',
			name: 'Toggle pause',
			callback: () => {
				void this.togglePause();
			},
		});

		this.addCommand({
			id: 'test-vault-search',
			name: 'Test vault search',
			callback: () => {
				void this.testVaultSearch();
			},
		});

		this.addCommand({
			id: 'reset-search-backend',
			name: 'Reset search backend (re-enable QMD)',
			callback: () => {
				this.resetSearchBackend();
				new Notice('Insights: search backend reset.');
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
			categoryTargets: {
				...DEFAULT_SETTINGS.categoryTargets,
				...(raw?.categoryTargets ?? {}),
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

	private async togglePause(): Promise<void> {
		this.settings.paused = !this.settings.paused;
		await this.saveSettings();
		this.store.refresh();
		new Notice(`Insights: ${this.settings.paused ? 'paused' : 'resumed'}.`);
	}

	private async testVaultSearch(): Promise<void> {
		const adapter = this.app.vault.adapter as FileSystemAdapter & { getBasePath?: () => string };
		const vaultPath = typeof adapter.getBasePath === 'function' ? adapter.getBasePath() : null;
		if (!vaultPath) {
			new Notice('Insights: cannot resolve vault filesystem path (mobile?).');
			return;
		}
		if (!this.settings.qmdEnabled) {
			new Notice('Insights: QMD disabled in settings; lexical fallback would handle vault search.');
			return;
		}
		try {
			const hits = await qmdQuery({
				query: 'test',
				limit: 1,
				vaultPath,
				binary: this.settings.qmdPath,
				timeoutMs: 5000,
			});
			if (hits.length === 0) {
				new Notice(`Insights: QMD ran ok but returned 0 hits for "test". Try indexing your vault?`, 8000);
			} else {
				const top = hits[0]!;
				new Notice(
					`Insights: QMD ok ✓ — top hit "${top.path}" (score ${top.score.toFixed(2)}).`,
					8000,
				);
			}
		} catch (err) {
			if (err instanceof QmdNotInstalledError) {
				new Notice('Insights: qmd binary not on PATH. Lexical fallback will be used.', 8000);
			} else {
				new Notice(`Insights: QMD error — ${(err as Error).message}`, 8000);
			}
		}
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
