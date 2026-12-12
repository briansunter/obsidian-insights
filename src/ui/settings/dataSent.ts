import type { SettingsSectionHost } from '../settingsTypes';
import {
	MAX_EXCERPT_CHARS,
	MAX_NOTE_CHARS_CAP,
	MIN_EXCERPT_CHARS,
	MIN_NOTE_CHARS_CAP,
} from '../../settingsModel';

export function renderDataSentSettings(host: SettingsSectionHost): void {
	const { rows, plugin, persistSettings } = host;
	rows.push({
		name: 'Data sent per run',
		searchable: false,
		render: (setting) => {
			setting.setHeading();
		},
	});

	rows.push({
		name: 'Max note characters per run',
		desc: `Longer drafts send only the section around the cursor and your recent edits, and the sidebar says so. Default 24000 (about 4,000 words). Allowed ${MIN_NOTE_CHARS_CAP}–${MAX_NOTE_CHARS_CAP}.`,
		render: (setting) => {
			setting.addText((text) =>
					text.setValue(String(plugin.settings.maxNoteChars)).onChange(async (value) => {
						const n = parseInt(value.replace(/[,_\s]/g, ''), 10);
						if (Number.isFinite(n) && n >= MIN_NOTE_CHARS_CAP && n <= MAX_NOTE_CHARS_CAP) {
							plugin.settings.maxNoteChars = n;
							await persistSettings();
						}
					}),
				);
		},
	});

	rows.push({
		name: 'Max related-note excerpt characters',
		desc: `Longest piece of another note returned to the model by one read. Default 4000. Allowed ${MIN_EXCERPT_CHARS}–${MAX_EXCERPT_CHARS}.`,
		render: (setting) => {
			setting.addText((text) =>
					text.setValue(String(plugin.settings.maxExcerptChars)).onChange(async (value) => {
						const n = parseInt(value.replace(/[,_\s]/g, ''), 10);
						if (Number.isFinite(n) && n >= MIN_EXCERPT_CHARS && n <= MAX_EXCERPT_CHARS) {
							plugin.settings.maxExcerptChars = n;
							await persistSettings();
						}
					}),
				);
		},
	});

	rows.push({
		name: 'Share full frontmatter',
		desc: 'Off: only the title, tags and aliases properties are sent; other properties are replaced with a placeholder. On: every property is sent.',
		render: (setting) => {
			setting.addToggle((t) =>
					t.setValue(plugin.settings.sendFullFrontmatter).onChange(async (v) => {
						plugin.settings.sendFullFrontmatter = v;
						await persistSettings();
					}),
				);
		},
	});
}
