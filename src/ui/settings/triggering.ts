import type { SettingsSectionHost } from '../settingsTypes';


export function renderTriggeringSettings(host: SettingsSectionHost): void {
	const { rows, plugin, persistSettings } = host;
	rows.push({
		name: 'Triggering',
		searchable: false,
		render: (setting) => {
			setting.setHeading();
		},
	});

	rows.push({
		name: 'Auto-run on edit',
		desc: 'Send the open note and any vault excerpts used for insights to your selected provider after you stop typing.',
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
		desc: 'Pause all insight generation. Persists across sessions. Manual regenerate still works.',
		render: (setting) => {
			setting.addToggle((t) =>
					t.setValue(plugin.settings.paused).onChange(async (v) => {
						plugin.settings.paused = v;
						await persistSettings();
					}),
				);
		},
	});

	rows.push({
		name: 'Debounce (ms)',
		desc: 'How long to wait after you stop typing before auto-running. Default 10000 (10s) — keeps token costs down and avoids interrupting flow. Lower for faster feedback.',
		render: (setting) => {
			setting.addText((text) =>
					text
						.setValue(String(plugin.settings.debounceMs))
						.onChange(async (value) => {
							const n = parseInt(value, 10);
							if (Number.isFinite(n) && n >= 250 && n <= 60000) {
								plugin.settings.debounceMs = n;
								if (await persistSettings()) plugin.rebuildDebounce();
							}
						}),
				);
		},
	});

	rows.push({
		name: 'Document change threshold (chars)',
		desc: 'Skip auto-run unless the note has changed by at least this many characters since the last run. Default 120 (≈1-2 sentences). Lower = more sensitive (re-runs on small edits); higher = only after substantial typing. Manual regenerate ignores this.',
		render: (setting) => {
			setting.addText((text) =>
					text.setValue(String(plugin.settings.minDelta)).onChange(async (value) => {
						const n = parseInt(value, 10);
						if (Number.isFinite(n) && n >= 0) {
							plugin.settings.minDelta = n;
							await persistSettings();
						}
					}),
				);
		},
	});

	rows.push({
		name: 'Minimum note length',
		desc: 'Don\'t run on notes shorter than this many characters.',
		render: (setting) => {
			setting.addText((text) =>
					text
						.setValue(String(plugin.settings.minNoteChars))
						.onChange(async (value) => {
							const n = parseInt(value, 10);
							if (Number.isFinite(n) && n >= 0) {
								plugin.settings.minNoteChars = n;
								await persistSettings();
							}
						}),
				);
		},
	});
}
