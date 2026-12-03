import type { SettingsSectionHost } from '../settingsTypes';


export function renderIncrementalSettings(host: SettingsSectionHost): void {
	const { rows, plugin, persistSettings } = host;
	rows.push({
		name: 'Incremental updates',
		searchable: false,
		render: (setting) => {
			setting.setHeading();
		},
	});

	rows.push({
		name: 'Enable incremental updates',
		desc: 'Use diff-only revise calls and local re-anchoring instead of regenerating all insights every run. Big token savings; manual regenerate still does a full call.',
		render: (setting) => {
			setting.addToggle((t) =>
					t.setValue(plugin.settings.incrementalEnabled).onChange(async (v) => {
						plugin.settings.incrementalEnabled = v;
						await persistSettings();
					}),
				);
		},
	});

	rows.push({
		name: 'Drift threshold',
		desc: '0–1. When a kept anchor\'s text has drifted more than this much from its original (Levenshtein/length), force the next run to refresh the insight.',
		render: (setting) => {
			setting.addSlider((s) =>
					s
						.setLimits(0, 1, 0.05)
						.setValue(plugin.settings.driftThreshold)
						.onChange(async (value) => {
							plugin.settings.driftThreshold = value;
							await persistSettings();
						}),
				);
		},
	});

	rows.push({
		name: 'Stale fraction → full regenerate',
		desc: '0–1. If more than this fraction of insights go stale at once, fall back to a full regenerate instead of revise.',
		render: (setting) => {
			setting.addSlider((s) =>
					s
						.setLimits(0, 1, 0.05)
						.setValue(plugin.settings.staleFractionThreshold)
						.onChange(async (value) => {
							plugin.settings.staleFractionThreshold = value;
							await persistSettings();
						}),
				);
		},
	});

	rows.push({
		name: 'Max diff tokens',
		desc: 'Estimated input-token cap for diff hunks in revise mode. Over this → fall back to full.',
		render: (setting) => {
			setting.addText((text) =>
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
		},
	});

	rows.push({
		name: 'Cooldown after full (ms)',
		desc: 'After a full regenerate fires, skip auto-runs for this long. Manual regenerate still works.',
		render: (setting) => {
			setting.addText((text) =>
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
		},
	});
}
