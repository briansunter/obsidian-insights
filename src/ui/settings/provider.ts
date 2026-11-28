import { Setting } from 'obsidian';
import type { SettingsSectionHost } from '../settingsTypes';
import {
	PROVIDER_DEFAULT_BASE_URLS,
	PROVIDER_DEFAULT_MODELS,
	type ProviderId,
} from '../../settingsModel';

export function renderProviderSettings(host: SettingsSectionHost): void {
	const { containerEl, plugin, persistSettings, refresh } = host;
	new Setting(containerEl).setName('Provider').setHeading();

	new Setting(containerEl)
		.setName('Provider')
		.setDesc('Changing the provider clears the previous API key and custom endpoint.')
		.addDropdown((d) =>
			d
				.addOption('anthropic', 'Anthropic')
				.addOption('openai', 'OpenAI')
				.addOption('google', 'Google')
				.addOption('openrouter', 'OpenRouter')
				.setValue(plugin.settings.provider)
				.onChange(async (value) => {
					const provider = value as ProviderId;
					if (provider === plugin.settings.provider) return;
					plugin.settings.provider = provider;
					plugin.settings.apiKey = '';
					plugin.settings.baseUrl = '';
					plugin.settings.model = PROVIDER_DEFAULT_MODELS[provider];
					if (await persistSettings()) refresh();
				}),
		);

	new Setting(containerEl)
		.setName('API key')
		.setDesc('Sent only to the chosen provider. Stored in this vault\'s plugin data.json.')
		.addText((text) => {
			text.inputEl.type = 'password';
			text
				.setPlaceholder('sk-...')
				.setValue(plugin.settings.apiKey)
				.onChange(async (value) => {
					plugin.settings.apiKey = value.trim();
					await persistSettings();
				});
		});

	new Setting(containerEl)
		.setName('Model')
		.setDesc('Provider-specific model id.')
		.addText((text) =>
			text
				.setPlaceholder(PROVIDER_DEFAULT_MODELS[plugin.settings.provider])
				.setValue(plugin.settings.model)
				.onChange(async (value) => {
					plugin.settings.model = value.trim();
					await persistSettings();
				}),
		);

	new Setting(containerEl)
		.setName('Custom endpoint')
		.setDesc(
			`Override the provider base URL. Useful for proxies, local gateways (Ollama, LiteLLM), or self-hosted models. Leave blank to use the default (${PROVIDER_DEFAULT_BASE_URLS[plugin.settings.provider]}).`,
		)
		.addText((text) =>
			text
				.setPlaceholder(PROVIDER_DEFAULT_BASE_URLS[plugin.settings.provider])
				.setValue(plugin.settings.baseUrl ?? '')
				.onChange(async (value) => {
					plugin.settings.baseUrl = value.trim();
					await persistSettings();
				}),
		);

}
