import type { SettingDefinitionRender } from "obsidian";
import type InsightsPlugin from '../main';

export interface SettingsSectionHost {
	rows: SettingDefinitionRender[];
	plugin: InsightsPlugin;
	persistSettings: () => Promise<boolean>;
	refresh: () => void;
}
