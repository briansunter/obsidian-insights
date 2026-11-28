import { Setting } from 'obsidian';
import type { SettingsSectionHost } from '../settingsTypes';
import { CATEGORY_LABELS } from '../labels';
import { ALL_CATEGORIES } from '../../types';

export function renderOutputSettings(host: SettingsSectionHost): void {
	const { containerEl, plugin, persistSettings } = host;
	new Setting(containerEl).setName('Output').setHeading();

	new Setting(containerEl)
		.setName('Max insights per run')
		.setDesc('Hard cap on how many insights the model can return.')
		.addSlider((s) =>
			s
				.setLimits(1, 12, 1)
				.setValue(plugin.settings.maxInsights)
				.setDynamicTooltip()
				.onChange(async (value) => {
					plugin.settings.maxInsights = value;
					await persistSettings();
				}),
		);

	new Setting(containerEl)
		.setName('Default guidance')
		.setDesc('Free-form steering text included with every run. Editable inline in the sidebar.')
		.addTextArea((ta) =>
			ta
				.setValue(plugin.settings.defaultGuidance)
				.onChange(async (value) => {
					plugin.settings.defaultGuidance = value;
					await persistSettings();
				}),
		);

	new Setting(containerEl)
		.setName('Per-category target counts')
		.setDesc('Target number of insights per category per run. 0 disables that category. Total still capped at "Max insights per run".');

	for (const category of ALL_CATEGORIES) {
		new Setting(containerEl)
			.setName(CATEGORY_LABELS[category])
			.setDesc('')
			.addSlider((s) =>
				s
					.setLimits(0, 5, 1)
					.setValue(plugin.settings.categoryTargets[category] ?? 0)
					.setDynamicTooltip()
					.onChange(async (value) => {
						plugin.settings.categoryTargets[category] = value;
						plugin.settings.enabledCategories[category] = value > 0;
						await persistSettings();
					}),
			);
	}
}
