import type { SettingsSectionHost } from '../settingsTypes';
import { CATEGORY_LABELS } from '../labels';
import { ALL_CATEGORIES } from '../../types';

export function renderOutputSettings(host: SettingsSectionHost): void {
	const { rows, plugin, persistSettings } = host;
	rows.push({
		name: 'Output',
		searchable: false,
		render: (setting) => {
			setting.setHeading();
		},
	});

	rows.push({
		name: 'Max insights per run',
		desc: 'Hard cap on how many insights the model can return.',
		render: (setting) => {
			setting.addSlider((s) =>
					s
						.setLimits(1, 12, 1)
						.setValue(plugin.settings.maxInsights)
						.onChange(async (value) => {
							plugin.settings.maxInsights = value;
							await persistSettings();
						}),
				);
		},
	});

	rows.push({
		name: 'Default guidance',
		desc: 'Free-form steering text included with every run. Editable inline in the sidebar.',
		render: (setting) => {
			setting.addTextArea((ta) =>
					ta
						.setValue(plugin.settings.defaultGuidance)
						.onChange(async (value) => {
							plugin.settings.defaultGuidance = value;
							await persistSettings();
						}),
				);
		},
	});

	rows.push({
		name: 'Per-category target counts',
		desc: 'Target number of insights per category per run. 0 disables that category. Total still capped at "Max insights per run".',
		render: (setting) => {
		},
	});

	for (const category of ALL_CATEGORIES) {
		rows.push({
			name: CATEGORY_LABELS[category],
			desc: '',
			render: (setting) => {
				setting.addSlider((s) =>
						s
							.setLimits(0, 5, 1)
							.setValue(plugin.settings.categoryTargets[category] ?? 0)
							.onChange(async (value) => {
								plugin.settings.categoryTargets[category] = value;
								plugin.settings.enabledCategories[category] = value > 0;
								await persistSettings();
							}),
					);
			},
		});
	}
}
