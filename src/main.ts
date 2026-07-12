import { Notice, Plugin, type FileSystemAdapter, type WorkspaceLeaf } from 'obsidian';
import {
	InsightsSettingTab,
	normalizeSettings,
	type InsightsSettings,
} from './settings';
import { InsightsStore } from './runner/InsightsStore';
import { InsightsRunner } from './runner/InsightsRunner';
import { EditorWatcher } from './runner/EditorWatcher';
import { INSIGHTS_VIEW_TYPE, InsightsView } from './ui/InsightsView';
import { qmdQuery, QmdNotInstalledError } from './util/spawnQmd';

export default class InsightsPlugin extends Plugin {
	settings!: InsightsSettings;
	// Pristine deep copy of the last successfully loaded or saved settings — the
	// rollback point saveSettings restores when saveData rejects. The nested
	// category maps are copied (not aliased), so in-memory edits to this.settings
	// can never leak into it. Written only by loadSettings and a successful save.
	private lastPersistedSettings!: InsightsSettings;
	store!: InsightsStore;
	runner!: InsightsRunner;
	watcher!: EditorWatcher;
	// Lifecycle guard: true only between the start of onload() and the first
	// teardown step. onLayoutReady returns no unregister handle, so without this
	// a callback firing after teardown would start() a stopped watcher and re-bind
	// workspace listeners nothing ever removes. Every teardown path flips it off.
	private active = false;

	async onload(): Promise<void> {
		this.active = true;
		await this.loadSettings();
		// The plugin may have unloaded while we awaited loadSettings; if it did,
		// stop here rather than building half a plugin over a torn-down one.
		if (!this.active) return;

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
			if (!this.active) return;
			this.watcher.start();
		});

		this.register(() => {
			this.active = false;
			this.watcher.stop();
		});
		this.register(() => {
			this.active = false;
			this.runner.abort();
		});
	}

	onunload(): void {
		// Flip the guard off before Obsidian finishes teardown so a racing
		// onLayoutReady callback cannot start() the watcher after cleanup. The
		// registered callbacks above re-assert this before stop()/abort(). View
		// detach is handled by Obsidian when the plugin is disabled.
		this.active = false;
	}

	async loadSettings(): Promise<void> {
		this.settings = normalizeSettings(await this.loadData());
		// Seed the rollback snapshot from the freshly normalized load so a later
		// failed save has a known-good state to restore from.
		this.lastPersistedSettings = this.snapshotSettings(this.settings);
	}

	async saveSettings(): Promise<void> {
		try {
			await this.saveData(this.settings);
		} catch (err) {
			// saveData rejected, so nothing reached disk. Roll the in-memory
			// settings back to the last successfully persisted state and refresh
			// once so an open sidebar observes the revert — then rethrow so
			// callers (settings tab, togglePause) see the failure. The failed
			// candidate must not survive in this.settings.
			this.settings = this.snapshotSettings(this.lastPersistedSettings);
			this.store?.refresh();
			throw err;
		}
		// Success: the candidate just persisted becomes the new rollback point,
		// and one refresh makes the saved provider/model/auto-run/max-insights/
		// footer visible in an open sidebar without waiting for the next run.
		this.lastPersistedSettings = this.snapshotSettings(this.settings);
		this.store?.refresh();
	}

	/**
	 * Deep copy of settings with fresh enabledCategories/categoryTargets maps.
	 * Keeps lastPersistedSettings independent of this.settings: a plain spread
	 * would alias those nested category records, letting in-memory edits mutate
	 * the rollback point.
	 */
	private snapshotSettings(settings: InsightsSettings): InsightsSettings {
		return {
			...settings,
			enabledCategories: { ...settings.enabledCategories },
			categoryTargets: { ...settings.categoryTargets },
		};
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
