
import type { SettingsSectionHost } from './settingsTypes';
import { renderProviderSettings } from './settings/provider';
import { renderTriggeringSettings } from './settings/triggering';
import { renderIncrementalSettings } from './settings/incremental';
import { renderOutputSettings } from './settings/output';
import { renderVaultSearchSettings } from './settings/vaultSearch';

export type { SettingsSectionHost } from './settingsTypes';

export function renderSettingsSections(host: SettingsSectionHost): void {
	host.containerEl.empty();
	renderProviderSettings(host);
	renderTriggeringSettings(host);
	renderIncrementalSettings(host);
	renderOutputSettings(host);
	renderVaultSearchSettings(host);
}
