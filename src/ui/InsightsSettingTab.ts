import { displaySettingsRows, type SettingsRow } from "../settingsRows";
import { App, Notice, PluginSettingTab } from 'obsidian';
import type InsightsPlugin from '../main';
import { renderSettingsSections } from './settingSections';

export class InsightsSettingTab extends PluginSettingTab {
	plugin: InsightsPlugin;

	constructor(app: App, plugin: InsightsPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		displaySettingsRows(this.containerEl, this.getSettingDefinitions());
	}

	getSettingDefinitions(): SettingsRow[] {
		const rows: SettingsRow[] = [];
		renderSettingsSections({
			rows,
			plugin: this.plugin,
			persistSettings: () => this.persistSettings(),
			refresh: () => this.refreshSettings(),
		});
		return rows;
	}

	private refreshSettings(): void {
		if (typeof this.update === "function") this.update();
		else this.display();
	}

	private async persistSettings(): Promise<boolean> {
		try {
			await this.plugin.saveSettings();
			return true;
		} catch (err) {
			console.error('[insights] settings save failed:', err);
			new Notice('Insights: settings could not be saved; changes were reverted.');
			this.refreshSettings();
			return false;
		}
	}
}
