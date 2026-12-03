import { tool } from 'ai';
import { z } from 'zod';
import type { App, TFile } from 'obsidian';
import { createAbortError } from '../../util/abort';

export function findNotesByTag(app: App, getFiles: () => TFile[], signal?: AbortSignal) {
	return tool({
		description:
			'List notes that have a given tag. Useful for discovering related thinking the user has already tagged on a topic.',
		inputSchema: z.object({
			tag: z.string().describe('Tag without leading #, e.g. "writing/drafts" or "project/foo"'),
			limit: z.number().int().positive().max(20).default(10),
		}),
		execute: async ({ tag, limit }) => {
			// Pre-abort: a cancelled run must not enumerate the vault for a tag scan.
			if (signal?.aborted) throw createAbortError(signal);
			const target = tag.replace(/^#/, '').toLowerCase();
			const files = getFiles();
			const matches: Array<{ path: string; modifiedAt: number; firstHeading?: string }> = [];

			for (const file of files) {
				const cache = app.metadataCache.getFileCache(file);
				if (!cache) continue;
				const inline = (cache.tags ?? []).some(
					(t) => t.tag.replace(/^#/, '').toLowerCase() === target,
				);
				const fm: unknown = cache.frontmatter?.tags;
				const fmTags: string[] = Array.isArray(fm)
					? fm.map((t) => String(t))
					: typeof fm === 'string'
						? [fm]
						: [];
				const fmHit = fmTags.some((t) => t.replace(/^#/, '').toLowerCase() === target);
				if (!inline && !fmHit) continue;

				matches.push({
					path: file.path,
					modifiedAt: file.stat.mtime,
					firstHeading: cache.headings?.[0]?.heading,
				});
			}

			matches.sort((a, b) => b.modifiedAt - a.modifiedAt);
			return { ok: true, tag: target, notes: matches.slice(0, limit) };
		},
	});
}
