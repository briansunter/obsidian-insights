import { tool } from 'ai';
import { z } from 'zod';
import type { App } from 'obsidian';

export function listRecentNotes(app: App) {
	return tool({
		description:
			'List recently-modified notes in the vault. Useful for connections to current thinking — what the user has been working on lately.',
		parameters: z.object({
			limit: z.number().int().positive().max(20).default(10),
			sinceDays: z.number().int().positive().max(90).default(14),
		}),
		execute: async ({ limit, sinceDays }) => {
			const cutoff = Date.now() - sinceDays * 86400000;
			const files = app.vault.getMarkdownFiles();
			const recent = files
				.filter((f) => f.stat.mtime >= cutoff)
				.sort((a, b) => b.stat.mtime - a.stat.mtime)
				.slice(0, limit);

			const notes = recent.map((f) => {
				const cache = app.metadataCache.getFileCache(f);
				return {
					path: f.path,
					modifiedAt: f.stat.mtime,
					firstHeading: cache?.headings?.[0]?.heading,
				};
			});

			return { ok: true, sinceDays, notes };
		},
	});
}
