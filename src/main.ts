import { MarkdownView, Notice, Plugin, type WorkspaceLeaf } from 'obsidian';
import {
	InsightsSettingTab,
	normalizeSettings,
	type InsightsSettings,
} from './settings';
import { InsightsStore } from './runner/InsightsStore';
import { InsightsRunner } from './runner/InsightsRunner';
import { EditorWatcher } from './runner/EditorWatcher';
import { INSIGHTS_VIEW_TYPE, InsightsView } from './ui/InsightsView';

export default class InsightsPlugin extends Plugin {
	settings!: InsightsSettings;
	// Pristine deep copy of the last successfully loaded or saved settings — the
	// rollback point saveSettings restores when saveData rejects. The nested
	// category maps are copied (not aliased), so in-memory edits to this.settings
	// can never leak into it. Written only by loadSettings and a successful save.
	private lastPersistedSettings!: InsightsSettings;
	private saveQueue = Promise.resolve();
	private saveRevision = 0;
	store!: InsightsStore;
	runner!: InsightsRunner;
	watcher!: EditorWatcher;
	// Lifecycle guard: true only between the start of onload() and the first
	// teardown step. onLayoutReady returns no unregister handle, so without this
	// a callback firing after teardown would start() a stopped watcher and re-bind
	// workspace listeners nothing ever removes. Every teardown path flips it off.
	private active = false;
	// Coalesced edit reviews can observe the same outcome twice; remember what
	// was already surfaced so a failure notifies once and a result reveals once.
	private notifiedStatus: unknown = null;
	private revealedRunAt: number | null = null;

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
			onLeaveNote: () => this.runner.loadForActiveNote(),
			onTrigger: (reason) => {
				if (reason === 'leaf-change') {
					this.runner.loadForActiveNote();
					return;
				}
				const work = reason === 'edit' ? this.reviewEdit() : this.runner.run({ reason });
				work.catch((err) => console.error('[insights] automatic run failed:', err));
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
				this.runner.run({ force: true, reason: 'manual' })
					.catch((err) => console.error('[insights] run failed:', err));
			},
		});

		this.addCommand({
			id: 'toggle-pause',
			name: 'Toggle pause',
			callback: () => {
				void this.togglePause();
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

	saveSettings(): Promise<void> {
		const candidate = this.snapshotSettings(this.settings);
		const revision = ++this.saveRevision;
		const write = this.saveQueue.then(async () => {
			try {
				await this.saveData(candidate);
				this.lastPersistedSettings = candidate;
				// A settings change (new key, model or provider) deserves a fresh
				// automatic attempt rather than waiting out a failure backoff.
				this.runner?.resetAutoRetry();
			} catch (err) {
				if (revision === this.saveRevision) this.settings = this.snapshotSettings(this.lastPersistedSettings);
				throw err;
			} finally {
				this.store?.refresh();
			}
		});
		this.saveQueue = write.catch(() => {});
		return write;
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


	private async togglePause(): Promise<void> {
		this.settings.paused = !this.settings.paused;
		try {
			await this.saveSettings();
		} catch {
			new Notice('Could not save the pause setting.');
			return;
		}
		new Notice(`Insights: ${this.settings.paused ? 'paused' : 'resumed'}.`);
	}

	private async reviewEdit(): Promise<void> {
		const { workspace } = this.app;
		const editor = workspace.getActiveViewOfType(MarkdownView);
		if (!editor?.file || !this.settings.apiKey.trim()) return;
		const path = editor.file.path;
		const before = this.store.getState();
		await this.runner.run({ reason: 'edit' });
		const state = this.store.getState();
		if (!this.active || !this.settings.autoRun || this.settings.paused ||
			workspace.getActiveViewOfType(MarkdownView) !== editor || editor.file?.path !== path ||
			state.notePath !== path) return;
		const existing = workspace.getLeavesOfType(INSIGHTS_VIEW_TYPE)[0];
		if (state.status.kind === 'error') {
			// With the sidebar closed, an automatic failure would otherwise be silent.
			if (state.status !== before.status && state.status !== this.notifiedStatus && !existing) {
				this.notifiedStatus = state.status;
				new Notice(`Insights: ${state.status.message}`, 8000);
			}
			return;
		}
		// Only surface the sidebar for new model feedback, not a local re-anchor.
		if (state.lastRunAt === before.lastRunAt || state.lastRunAt === this.revealedRunAt ||
			state.lastMode === 'reanchor-only' || !state.insights.length) return;
		this.revealedRunAt = state.lastRunAt;
		const leaf = existing ?? workspace.getRightLeaf(false);
		if (!leaf) return;
		if (!existing) await leaf.setViewState({ type: INSIGHTS_VIEW_TYPE, active: false });
		if (this.active && workspace.getActiveViewOfType(MarkdownView) === editor && editor.file?.path === path) {
			await workspace.revealLeaf(leaf);
		}
	}

	private async activateView(): Promise<void> {
		const { workspace } = this.app;
		this.runner.loadForActiveNote();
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
