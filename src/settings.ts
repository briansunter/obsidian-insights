import { App, PluginSettingTab, Setting } from 'obsidian';
import type InsightsPlugin from './main';
import { ALL_CATEGORIES, type InsightCategory } from './types';

export type ProviderId = 'anthropic' | 'openai' | 'google' | 'openrouter';

export interface InsightsSettings {
	provider: ProviderId;
	apiKey: string;
	model: string;
	baseUrl?: string;

	autoRun: boolean;
	paused: boolean;
	debounceMs: number;
	minDelta: number;
	minNoteChars: number;

	maxInsights: number;
	enabledCategories: Record<InsightCategory, boolean>;
	categoryTargets: Record<InsightCategory, number>;
	defaultGuidance: string;
	showThinking: boolean;

	qmdPath: string;
	qmdEnabled: boolean;
	maxSearchFiles: number;
	maxFileSizeKb: number;

	maxTokens: number;

	incrementalEnabled: boolean;
	driftThreshold: number;
	staleFractionThreshold: number;
	maxDiffTokens: number;
	cooldownAfterFullMs: number;
}

export const DEFAULT_SETTINGS: InsightsSettings = {
	provider: 'anthropic',
	apiKey: '',
	model: 'claude-haiku-4-5-20251001',
	baseUrl: '',

	autoRun: true,
	paused: false,
	debounceMs: 10000,
	minDelta: 120,
	minNoteChars: 40,

	maxInsights: 6,
	enabledCategories: Object.fromEntries(
		ALL_CATEGORIES.map((c) => [c, true]),
	) as Record<InsightCategory, boolean>,
	categoryTargets: {
		improvement: 2,
		'next-idea': 1,
		connection: 1,
		'counter-argument': 1,
		reference: 1,
		custom: 0,
	},
	defaultGuidance: '',
	showThinking: false,

	qmdPath: 'qmd',
	qmdEnabled: true,
	maxSearchFiles: 1000,
	maxFileSizeKb: 500,

	maxTokens: 1500,

	incrementalEnabled: true,
	driftThreshold: 0.4,
	staleFractionThreshold: 0.5,
	maxDiffTokens: 800,
	cooldownAfterFullMs: 30000,
};

const PROVIDER_DEFAULT_MODELS: Record<ProviderId, string> = {
	anthropic: 'claude-haiku-4-5-20251001',
	openai: 'gpt-4o-mini',
	google: 'gemini-2.0-flash',
	openrouter: 'anthropic/claude-haiku-4.5',
};

const PROVIDER_DEFAULT_BASE_URLS: Record<ProviderId, string> = {
	anthropic: 'https://api.anthropic.com/v1',
	openai: 'https://api.openai.com/v1',
	google: 'https://generativelanguage.googleapis.com/v1beta',
	openrouter: 'https://openrouter.ai/api/v1',
};

export class InsightsSettingTab extends PluginSettingTab {
	plugin: InsightsPlugin;

	constructor(app: App, plugin: InsightsPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl).setName('Provider').setHeading();

		new Setting(containerEl)
			.setName('Provider')
			.setDesc('Which LLM provider to call for insights.')
			.addDropdown((d) =>
				d
					.addOption('anthropic', 'Anthropic')
					.addOption('openai', 'OpenAI')
					.addOption('google', 'Google')
					.addOption('openrouter', 'OpenRouter')
					.setValue(this.plugin.settings.provider)
					.onChange(async (value) => {
						const provider = value as ProviderId;
						this.plugin.settings.provider = provider;
						this.plugin.settings.model = PROVIDER_DEFAULT_MODELS[provider];
						await this.plugin.saveSettings();
						this.display();
					}),
			);

		new Setting(containerEl)
			.setName('API key')
			.setDesc('Sent only to the chosen provider. Stored in this vault\'s plugin data.json.')
			.addText((text) => {
				text.inputEl.type = 'password';
				text
					.setPlaceholder('sk-...')
					.setValue(this.plugin.settings.apiKey)
					.onChange(async (value) => {
						this.plugin.settings.apiKey = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName('Model')
			.setDesc('Provider-specific model id.')
			.addText((text) =>
				text
					.setPlaceholder(PROVIDER_DEFAULT_MODELS[this.plugin.settings.provider])
					.setValue(this.plugin.settings.model)
					.onChange(async (value) => {
						this.plugin.settings.model = value.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('Custom endpoint')
			.setDesc(
				`Override the provider base URL. Useful for proxies, local gateways (Ollama, LiteLLM), or self-hosted models. Leave blank to use the default (${PROVIDER_DEFAULT_BASE_URLS[this.plugin.settings.provider]}).`,
			)
			.addText((text) =>
				text
					.setPlaceholder(PROVIDER_DEFAULT_BASE_URLS[this.plugin.settings.provider])
					.setValue(this.plugin.settings.baseUrl ?? '')
					.onChange(async (value) => {
						this.plugin.settings.baseUrl = value.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName('Triggering').setHeading();

		new Setting(containerEl)
			.setName('Auto-run on edit')
			.setDesc('Automatically generate insights as you type (debounced).')
			.addToggle((t) =>
				t.setValue(this.plugin.settings.autoRun).onChange(async (v) => {
					this.plugin.settings.autoRun = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName('Pause')
			.setDesc('Pause all insight generation. Persists across sessions. Manual regenerate still works.')
			.addToggle((t) =>
				t.setValue(this.plugin.settings.paused).onChange(async (v) => {
					this.plugin.settings.paused = v;
					await this.plugin.saveSettings();
					this.plugin.store.refresh();
				}),
			);

		new Setting(containerEl)
			.setName('Debounce (ms)')
			.setDesc('How long to wait after you stop typing before auto-running. Default 10000 (10s) — keeps token costs down and avoids interrupting flow. Lower for faster feedback.')
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings.debounceMs))
					.onChange(async (value) => {
						const n = parseInt(value, 10);
						if (Number.isFinite(n) && n >= 250 && n <= 60000) {
							this.plugin.settings.debounceMs = n;
							await this.plugin.saveSettings();
							this.plugin.rebuildDebounce();
						}
					}),
			);

		new Setting(containerEl)
			.setName('Document change threshold (chars)')
			.setDesc('Skip auto-run unless the note has changed by at least this many characters since the last run. Default 120 (≈1-2 sentences). Lower = more sensitive (re-runs on small edits); higher = only after substantial typing. Manual regenerate ignores this.')
			.addText((text) =>
				text.setValue(String(this.plugin.settings.minDelta)).onChange(async (value) => {
					const n = parseInt(value, 10);
					if (Number.isFinite(n) && n >= 0) {
						this.plugin.settings.minDelta = n;
						await this.plugin.saveSettings();
					}
				}),
			);

		new Setting(containerEl)
			.setName('Minimum note length')
			.setDesc('Don\'t run on notes shorter than this many characters.')
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings.minNoteChars))
					.onChange(async (value) => {
						const n = parseInt(value, 10);
						if (Number.isFinite(n) && n >= 0) {
							this.plugin.settings.minNoteChars = n;
							await this.plugin.saveSettings();
						}
					}),
			);

		new Setting(containerEl).setName('Incremental updates').setHeading();

		new Setting(containerEl)
			.setName('Enable incremental updates')
			.setDesc('Use diff-only revise calls and local re-anchoring instead of regenerating all insights every run. Big token savings; manual regenerate still does a full call.')
			.addToggle((t) =>
				t.setValue(this.plugin.settings.incrementalEnabled).onChange(async (v) => {
					this.plugin.settings.incrementalEnabled = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName('Drift threshold')
			.setDesc('0–1. When a kept anchor\'s text has drifted more than this much from its original (Levenshtein/length), force the next run to refresh the insight.')
			.addSlider((s) =>
				s
					.setLimits(0, 1, 0.05)
					.setValue(this.plugin.settings.driftThreshold)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.driftThreshold = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('Stale fraction → full regenerate')
			.setDesc('0–1. If more than this fraction of insights go stale at once, fall back to a full regenerate instead of revise.')
			.addSlider((s) =>
				s
					.setLimits(0, 1, 0.05)
					.setValue(this.plugin.settings.staleFractionThreshold)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.staleFractionThreshold = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('Max diff tokens')
			.setDesc('Estimated input-token cap for diff hunks in revise mode. Over this → fall back to full.')
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings.maxDiffTokens))
					.onChange(async (value) => {
						const n = parseInt(value, 10);
						if (Number.isFinite(n) && n >= 100) {
							this.plugin.settings.maxDiffTokens = n;
							await this.plugin.saveSettings();
						}
					}),
			);

		new Setting(containerEl)
			.setName('Cooldown after full (ms)')
			.setDesc('After a full regenerate fires, skip auto-runs for this long. Manual regenerate still works.')
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings.cooldownAfterFullMs))
					.onChange(async (value) => {
						const n = parseInt(value, 10);
						if (Number.isFinite(n) && n >= 0) {
							this.plugin.settings.cooldownAfterFullMs = n;
							await this.plugin.saveSettings();
						}
					}),
			);

		new Setting(containerEl).setName('Output').setHeading();

		new Setting(containerEl)
			.setName('Max insights per run')
			.setDesc('Hard cap on how many insights the model can return.')
			.addSlider((s) =>
				s
					.setLimits(1, 12, 1)
					.setValue(this.plugin.settings.maxInsights)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.maxInsights = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('Default guidance')
			.setDesc('Free-form steering text included with every run. Editable inline in the sidebar.')
			.addTextArea((ta) =>
				ta
					.setValue(this.plugin.settings.defaultGuidance)
					.onChange(async (value) => {
						this.plugin.settings.defaultGuidance = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('Per-category target counts')
			.setDesc('Target number of insights per category per run. 0 disables that category. Total still capped at "Max insights per run".');

		for (const category of ALL_CATEGORIES) {
			new Setting(containerEl)
				.setName(category)
				.setDesc('')
				.addSlider((s) =>
					s
						.setLimits(0, 5, 1)
						.setValue(this.plugin.settings.categoryTargets[category] ?? 0)
						.setDynamicTooltip()
						.onChange(async (value) => {
							this.plugin.settings.categoryTargets[category] = value;
							this.plugin.settings.enabledCategories[category] = value > 0;
							await this.plugin.saveSettings();
						}),
				);
		}

		new Setting(containerEl).setName('Vault search (connections)').setHeading();

		new Setting(containerEl)
			.setName('Use QMD if available')
			.setDesc('Spawn the local qmd binary for semantic vault search. Falls back to lexical scan if qmd is missing.')
			.addToggle((t) =>
				t.setValue(this.plugin.settings.qmdEnabled).onChange(async (v) => {
					this.plugin.settings.qmdEnabled = v;
					await this.plugin.saveSettings();
					this.plugin.resetSearchBackend();
				}),
			);

		new Setting(containerEl)
			.setName('qmd binary path')
			.setDesc('Path to the qmd binary or just "qmd" to use PATH.')
			.addText((text) =>
				text
					.setPlaceholder('qmd')
					.setValue(this.plugin.settings.qmdPath)
					.onChange(async (value) => {
						this.plugin.settings.qmdPath = value.trim() || 'qmd';
						await this.plugin.saveSettings();
						this.plugin.resetSearchBackend();
					}),
			);

		new Setting(containerEl)
			.setName('Lexical fallback: max files')
			.setDesc('Cap how many notes the in-process search scans.')
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings.maxSearchFiles))
					.onChange(async (value) => {
						const n = parseInt(value, 10);
						if (Number.isFinite(n) && n > 0) {
							this.plugin.settings.maxSearchFiles = n;
							await this.plugin.saveSettings();
						}
					}),
			);

		new Setting(containerEl)
			.setName('Lexical fallback: max file size (KB)')
			.setDesc('Skip very large notes during in-process search to keep runs responsive.')
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings.maxFileSizeKb))
					.onChange(async (value) => {
						const n = parseInt(value, 10);
						if (Number.isFinite(n) && n > 0) {
							this.plugin.settings.maxFileSizeKb = n;
							await this.plugin.saveSettings();
						}
					}),
			);

		new Setting(containerEl).setName('Cost guardrails').setHeading();

		new Setting(containerEl)
			.setName('Max output tokens')
			.setDesc('Per-run upper bound on tokens the model can generate.')
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings.maxTokens))
					.onChange(async (value) => {
						const n = parseInt(value, 10);
						if (Number.isFinite(n) && n > 0) {
							this.plugin.settings.maxTokens = n;
							await this.plugin.saveSettings();
						}
					}),
			);

		const disclosure = containerEl.createDiv({ cls: 'insights-disclosure' });
		disclosure.createEl('p', {
			text: 'Privacy: when a run fires, the active note text, your guidance, and any vault note slices the model fetches via tools are sent to the chosen LLM provider. No data is sent to servers other than the provider you select.',
		});
	}
}
