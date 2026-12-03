import type { SettingDefinitionRender } from "obsidian";
import { App, Notice, PluginSettingTab } from 'obsidian';
import type InsightsPlugin from '../main';
import { renderSettingsSections } from './settingSections';

export class InsightsSettingTab extends PluginSettingTab {
	plugin: InsightsPlugin;

	constructor(app: App, plugin: InsightsPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}


	getSettingDefinitions(): SettingDefinitionRender[] {
		const rows: SettingDefinitionRender[] = [];
		renderSettingsSections({
			rows,
			plugin: this.plugin,
			persistSettings: () => this.persistSettings(),
			refresh: () => this.refreshSettings(),
		});
		return rows;
	}

	private refreshSettings(): void {
		this.update();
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
