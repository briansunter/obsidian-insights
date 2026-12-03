import { tool } from 'ai';
import { z } from 'zod';
import type { App, TFile } from 'obsidian';
import { createAbortError } from '../../util/abort';

export function listRecentNotes(app: App, getFiles: () => TFile[], signal?: AbortSignal) {
	return tool({
		description:
			'List recently-modified notes among the open and directly linked notes. Useful for connections to current thinking — what the user has been working on lately.',
		inputSchema: z.object({
			limit: z.number().int().positive().max(20).default(10),
			sinceDays: z.number().int().positive().max(90).default(14),
		}),
		execute: async ({ limit, sinceDays }) => {
			// Pre-abort: a cancelled run must not enumerate the vault for a recency scan.
			if (signal?.aborted) throw createAbortError(signal);
			const cutoff = Date.now() - sinceDays * 86400000;
			const files = getFiles();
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
