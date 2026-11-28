import { Setting } from 'obsidian';
import type { SettingsSectionHost } from '../settingsTypes';


export function renderTriggeringSettings(host: SettingsSectionHost): void {
	const { containerEl, plugin, persistSettings } = host;
	new Setting(containerEl).setName('Triggering').setHeading();

	new Setting(containerEl)
		.setName('Auto-run on edit')
		.setDesc('Send the open note and any vault excerpts used for insights to your selected provider after you stop typing.')
		.addToggle((t) =>
			t.setValue(plugin.settings.autoRun).onChange(async (v) => {
				plugin.settings.autoRun = v;
				await persistSettings();
			}),
		);

	new Setting(containerEl)
		.setName('Pause')
		.setDesc('Pause all insight generation. Persists across sessions. Manual regenerate still works.')
		.addToggle((t) =>
			t.setValue(plugin.settings.paused).onChange(async (v) => {
				plugin.settings.paused = v;
				await persistSettings();
			}),
		);

	new Setting(containerEl)
		.setName('Debounce (ms)')
		.setDesc('How long to wait after you stop typing before auto-running. Default 10000 (10s) — keeps token costs down and avoids interrupting flow. Lower for faster feedback.')
		.addText((text) =>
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

	new Setting(containerEl)
		.setName('Document change threshold (chars)')
		.setDesc('Skip auto-run unless the note has changed by at least this many characters since the last run. Default 120 (≈1-2 sentences). Lower = more sensitive (re-runs on small edits); higher = only after substantial typing. Manual regenerate ignores this.')
		.addText((text) =>
			text.setValue(String(plugin.settings.minDelta)).onChange(async (value) => {
				const n = parseInt(value, 10);
				if (Number.isFinite(n) && n >= 0) {
					plugin.settings.minDelta = n;
					await persistSettings();
				}
			}),
		);

	new Setting(containerEl)
		.setName('Minimum note length')
		.setDesc('Don\'t run on notes shorter than this many characters.')
		.addText((text) =>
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
}
