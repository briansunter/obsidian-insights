// Pure settings data and normalization live here; the UI controls are kept in
// ./ui/settingSections.ts so this module remains a small compatibility boundary.
export {
	DEFAULT_SETTINGS,
	normalizeSettings,
	type InsightsSettings,
	type ProviderId,
} from './settingsModel';
export { InsightsSettingTab } from './ui/InsightsSettingTab';
