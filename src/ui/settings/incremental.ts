import { Setting } from 'obsidian';
import type { SettingsSectionHost } from '../settingsTypes';


export function renderIncrementalSettings(host: SettingsSectionHost): void {
	const { containerEl, plugin, persistSettings } = host;
	new Setting(containerEl).setName('Incremental updates').setHeading();

	new Setting(containerEl)
		.setName('Enable incremental updates')
		.setDesc('Use diff-only revise calls and local re-anchoring instead of regenerating all insights every run. Big token savings; manual regenerate still does a full call.')
		.addToggle((t) =>
			t.setValue(plugin.settings.incrementalEnabled).onChange(async (v) => {
				plugin.settings.incrementalEnabled = v;
				await persistSettings();
			}),
		);

	new Setting(containerEl)
		.setName('Drift threshold')
		.setDesc('0–1. When a kept anchor\'s text has drifted more than this much from its original (Levenshtein/length), force the next run to refresh the insight.')
		.addSlider((s) =>
			s
				.setLimits(0, 1, 0.05)
				.setValue(plugin.settings.driftThreshold)
				.setDynamicTooltip()
				.onChange(async (value) => {
					plugin.settings.driftThreshold = value;
					await persistSettings();
				}),
		);

	new Setting(containerEl)
		.setName('Stale fraction → full regenerate')
		.setDesc('0–1. If more than this fraction of insights go stale at once, fall back to a full regenerate instead of revise.')
		.addSlider((s) =>
			s
				.setLimits(0, 1, 0.05)
				.setValue(plugin.settings.staleFractionThreshold)
				.setDynamicTooltip()
				.onChange(async (value) => {
					plugin.settings.staleFractionThreshold = value;
					await persistSettings();
				}),
		);

	new Setting(containerEl)
		.setName('Max diff tokens')
		.setDesc('Estimated input-token cap for diff hunks in revise mode. Over this → fall back to full.')
		.addText((text) =>
			text
				.setValue(String(plugin.settings.maxDiffTokens))
				.onChange(async (value) => {
					const n = parseInt(value, 10);
					if (Number.isFinite(n) && n >= 100) {
						plugin.settings.maxDiffTokens = n;
						await persistSettings();
					}
				}),
		);

	new Setting(containerEl)
		.setName('Cooldown after full (ms)')
		.setDesc('After a full regenerate fires, skip auto-runs for this long. Manual regenerate still works.')
		.addText((text) =>
			text
				.setValue(String(plugin.settings.cooldownAfterFullMs))
				.onChange(async (value) => {
					const n = parseInt(value, 10);
					if (Number.isFinite(n) && n >= 0) {
						plugin.settings.cooldownAfterFullMs = n;
						await persistSettings();
					}
				}),
		);
}
