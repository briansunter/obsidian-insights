import type { SettingsSectionHost } from '../settingsTypes';

/**
 * Rendered first in the settings tab so the switch that controls automatic
 * sending is the first thing a user sees.
 */
export function renderAutomaticSettings(host: SettingsSectionHost): void {
	const { rows, plugin, persistSettings } = host;
	rows.push({
		name: 'Automatic reviews',
		searchable: false,
		render: (setting) => {
			setting.setHeading();
		},
	});

	rows.push({
		name: 'Auto-run on edit',
		desc: 'On: after you stop typing, Insights sends the open note and any related-note excerpts to your provider and shows feedback. Off: nothing is sent until you select Generate or run the Regenerate command.',
		render: (setting) => {
			setting.addToggle((t) =>
					t.setValue(plugin.settings.autoRun).onChange(async (v) => {
						plugin.settings.autoRun = v;
						await persistSettings();
					}),
				);
		},
	});

	rows.push({
		name: 'Pause',
		desc: 'Pause all automatic insight generation. Persists across sessions. Also available from the sidebar and the Toggle pause command. Generate still works.',
		render: (setting) => {
			setting.addToggle((t) =>
					t.setValue(plugin.settings.paused).onChange(async (v) => {
						plugin.settings.paused = v;
						await persistSettings();
					}),
				);
		},
	});
}
