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
	debounceMs: number;
	minDelta: number;
	minNoteChars: number;

	maxInsights: number;
	enabledCategories: Record<InsightCategory, boolean>;
	defaultGuidance: string;
	showThinking: boolean;

	qmdPath: string;
	qmdEnabled: boolean;
	maxSearchFiles: number;
	maxFileSizeKb: number;

	maxTokens: number;
}

export const DEFAULT_SETTINGS: InsightsSettings = {
	provider: 'anthropic',
	apiKey: '',
	model: 'claude-haiku-4-5-20251001',
	baseUrl: '',

	autoRun: true,
	debounceMs: 2000,
	minDelta: 8,
	minNoteChars: 40,

	maxInsights: 6,
	enabledCategories: Object.fromEntries(
		ALL_CATEGORIES.map((c) => [c, true]),
	) as Record<InsightCategory, boolean>,
	defaultGuidance: '',
	showThinking: false,

	qmdPath: 'qmd',
	qmdEnabled: true,
	maxSearchFiles: 1000,
	maxFileSizeKb: 500,

	maxTokens: 1500,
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
			.setName('Debounce (ms)')
			.setDesc('How long to wait after the last keystroke before triggering a run.')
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
			.setName('Minimum character delta')
			.setDesc('Skip runs when fewer than N characters changed since last run.')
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

		const catSetting = new Setting(containerEl)
			.setName('Enabled categories')
			.setDesc('Insight categories the model is allowed to emit.');
		const catWrap = catSetting.controlEl.createDiv({ cls: 'insights-cat-toggles' });
		for (const category of ALL_CATEGORIES) {
			const label = catWrap.createEl('label', { cls: 'insights-cat-toggle' });
			const cb = label.createEl('input', { type: 'checkbox' });
			cb.checked = this.plugin.settings.enabledCategories[category] !== false;
			label.appendText(' ' + category);
			cb.addEventListener('change', () => {
				this.plugin.settings.enabledCategories[category] = cb.checked;
				void this.plugin.saveSettings();
			});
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
