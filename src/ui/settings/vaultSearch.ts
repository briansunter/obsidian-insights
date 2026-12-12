import type { SettingsSectionHost } from '../settingsTypes';


export function renderVaultSearchSettings(host: SettingsSectionHost): void {
	const { rows, plugin, persistSettings } = host;
	rows.push({
		name: 'Vault search (connections)',
		searchable: false,
		render: (setting) => {
			setting.setHeading();
		},
	});

	rows.push({
		name: 'Search max files',
		desc: 'Cap how many notes the in-process search scans.',
		render: (setting) => {
			setting.addText((text) =>
					text
						.setValue(String(plugin.settings.maxSearchFiles))
						.onChange(async (value) => {
							const n = parseInt(value, 10);
							if (Number.isFinite(n) && n > 0) {
								plugin.settings.maxSearchFiles = n;
								await persistSettings();
							}
						}),
				);
		},
	});

	rows.push({
		name: 'Search max file size (KB)',
		desc: 'Skip very large notes during in-process search to keep runs responsive.',
		render: (setting) => {
			setting.addText((text) =>
					text
						.setValue(String(plugin.settings.maxFileSizeKb))
						.onChange(async (value) => {
							const n = parseInt(value, 10);
							if (Number.isFinite(n) && n > 0) {
								plugin.settings.maxFileSizeKb = n;
								await persistSettings();
							}
						}),
				);
		},
	});

	rows.push({
		name: 'Cost guardrails',
		searchable: false,
		render: (setting) => {
			setting.setHeading();
		},
	});

	rows.push({
		name: 'Max output tokens',
		desc: 'Per-run upper bound on tokens the model can generate.',
		render: (setting) => {
			setting.addText((text) =>
					text
						.setValue(String(plugin.settings.maxTokens))
						.onChange(async (value) => {
							const n = parseInt(value, 10);
							if (Number.isFinite(n) && n > 0) {
								plugin.settings.maxTokens = n;
								await persistSettings();
							}
						}),
				);
		},
	});

	rows.push({
		name: 'Data sent to your provider',
		desc: 'When Insights runs, your chosen provider receives the active note (up to the per-run character limit), your guidance, and capped excerpts of related notes. Frontmatter is limited to title, tags and aliases unless you share it in full.',
		render: (setting) => { setting.settingEl.addClass('insights-disclosure'); },
	});
}
