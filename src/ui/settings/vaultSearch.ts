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
		name: 'Use QMD if available',
		desc: 'Spawn the local qmd binary for semantic vault search. Falls back to lexical scan if qmd is missing.',
		render: (setting) => {
			setting.addToggle((t) =>
					t.setValue(plugin.settings.qmdEnabled).onChange(async (v) => {
						plugin.settings.qmdEnabled = v;
						if (await persistSettings()) plugin.resetSearchBackend();
					}),
				);
		},
	});

	rows.push({
		name: 'qmd binary path',
		desc: 'Path to the qmd binary or just "qmd" to use PATH.',
		render: (setting) => {
			setting.addText((text) =>
					text
						.setPlaceholder('qmd')
						.setValue(plugin.settings.qmdPath)
						.onChange(async (value) => {
							plugin.settings.qmdPath = value.trim() || 'qmd';
							if (await persistSettings()) plugin.resetSearchBackend();
						}),
				);
		},
	});

	rows.push({
		name: 'Lexical fallback: max files',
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
		name: 'Lexical fallback: max file size (KB)',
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
		desc: 'When you run Insights, your chosen provider receives the active note, your guidance, and any vault excerpts retrieved for the run.',
		render: (setting) => { setting.settingEl.addClass('insights-disclosure'); },
	});
}
