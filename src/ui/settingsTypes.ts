import type { SettingsRow } from "../settingsRows";
import type InsightsPlugin from '../main';

export interface SettingsSectionHost {
	rows: SettingsRow[];
	plugin: InsightsPlugin;
	persistSettings: () => Promise<boolean>;
	refresh: () => void;
}
