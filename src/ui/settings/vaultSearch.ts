import { Setting } from 'obsidian';
import type { SettingsSectionHost } from '../settingsTypes';


export function renderVaultSearchSettings(host: SettingsSectionHost): void {
	const { containerEl, plugin, persistSettings } = host;
	new Setting(containerEl).setName('Vault search (connections)').setHeading();

	new Setting(containerEl)
		.setName('Use QMD if available')
		.setDesc('Spawn the local qmd binary for semantic vault search. Falls back to lexical scan if qmd is missing.')
		.addToggle((t) =>
			t.setValue(plugin.settings.qmdEnabled).onChange(async (v) => {
				plugin.settings.qmdEnabled = v;
				if (await persistSettings()) plugin.resetSearchBackend();
			}),
		);

	new Setting(containerEl)
		.setName('qmd binary path')
		.setDesc('Path to the qmd binary or just "qmd" to use PATH.')
		.addText((text) =>
			text
				.setPlaceholder('qmd')
				.setValue(plugin.settings.qmdPath)
				.onChange(async (value) => {
					plugin.settings.qmdPath = value.trim() || 'qmd';
					if (await persistSettings()) plugin.resetSearchBackend();
				}),
		);

	new Setting(containerEl)
		.setName('Lexical fallback: max files')
		.setDesc('Cap how many notes the in-process search scans.')
		.addText((text) =>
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

	new Setting(containerEl)
		.setName('Lexical fallback: max file size (KB)')
		.setDesc('Skip very large notes during in-process search to keep runs responsive.')
		.addText((text) =>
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

	new Setting(containerEl).setName('Cost guardrails').setHeading();

	new Setting(containerEl)
		.setName('Max output tokens')
		.setDesc('Per-run upper bound on tokens the model can generate.')
		.addText((text) =>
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

	const disclosure = containerEl.createDiv({ cls: 'insights-disclosure' });
	disclosure.createEl('p', {
		text: 'Privacy: when a run fires, the active note text, your guidance, and any vault note slices the model fetches via tools are sent to the chosen LLM provider. No data is sent to servers other than the provider you select.',
	});
}
