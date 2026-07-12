import type InsightsPlugin from '../main';

export interface SettingsSectionHost {
	containerEl: HTMLElement;
	plugin: InsightsPlugin;
	persistSettings: () => Promise<boolean>;
	refresh: () => void;
}
