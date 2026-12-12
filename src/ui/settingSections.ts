
import type { SettingsSectionHost } from './settingsTypes';
import { renderAutomaticSettings } from './settings/automatic';
import { renderDataSentSettings } from './settings/dataSent';
import { renderProviderSettings } from './settings/provider';
import { renderTriggeringSettings } from './settings/triggering';
import { renderIncrementalSettings } from './settings/incremental';
import { renderOutputSettings } from './settings/output';
import { renderVaultSearchSettings } from './settings/vaultSearch';

export type { SettingsSectionHost } from './settingsTypes';

export function renderSettingsSections(host: SettingsSectionHost): void {
	renderAutomaticSettings(host);
	renderProviderSettings(host);
	renderDataSentSettings(host);
	renderTriggeringSettings(host);
	renderIncrementalSettings(host);
	renderOutputSettings(host);
	renderVaultSearchSettings(host);
}
