import { tool } from 'ai';
import { z } from 'zod';
import { TFile, type App } from 'obsidian';
import { createAbortError } from '../../util/abort';
import { shareableFrontmatter } from '../contextLimits';

export function getNoteMetadata(app: App, getFiles: () => TFile[], signal?: AbortSignal, fullFrontmatter = false) {
	return tool({
		description:
			'Compact summary of a vault note: frontmatter (title, tags and aliases unless the user shares more), headings outline, tags, link counts, dates. Cheap orientation tool — use before deciding whether to read_note.',
		inputSchema: z.object({
			path: z.string(),
		}),
		execute: async ({ path }) => {
			// Pre-abort: a cancelled run must not read the vault at all.
			if (signal?.aborted) throw createAbortError(signal);
			const file = app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) {
				return { ok: false, error: `Not a file: ${path}` };
			}
			const cache = app.metadataCache.getFileCache(file);
			const content = await app.vault.cachedRead(file);
			// cachedRead yields, so the run may have been cancelled while we waited —
			// stop before summarising and returning metadata.
			if (signal?.aborted) throw createAbortError(signal);
			const lineCount = content.split('\n').length;
			const wordCount = content.trim().length === 0 ? 0 : content.trim().split(/\s+/).length;

			const tags = new Set<string>();
			for (const t of cache?.tags ?? []) tags.add(t.tag.replace(/^#/, ''));
			const fmTags: unknown = cache?.frontmatter?.tags;
			if (Array.isArray(fmTags)) for (const t of fmTags) tags.add(String(t).replace(/^#/, ''));
			else if (typeof fmTags === 'string') tags.add(fmTags.replace(/^#/, ''));

			const headings = (cache?.headings ?? []).map((h) => ({
				level: h.level,
				text: h.heading,
				line: (h.position.start.line ?? 0) + 1,
			}));

			const incoming = countIncomingLinks(app, path, getFiles());
			const outgoing = (cache?.links ?? []).length + (cache?.embeds ?? []).length;

			return {
				ok: true,
				path,
				frontmatter: shareableFrontmatter(cache?.frontmatter, fullFrontmatter),
				headings,
				tags: Array.from(tags),
				wordCount,
				lineCount,
				incomingLinks: incoming,
				outgoingLinks: outgoing,
				createdAt: file.stat.ctime,
				modifiedAt: file.stat.mtime,
			};
		},
	});
}

function countIncomingLinks(app: App, target: string, files: TFile[]): number {
	const resolved = app.metadataCache.resolvedLinks ?? {};
	let count = 0;
	for (const file of files) {
		const targets = resolved[file.path];
		if (targets && typeof targets === 'object' && target in targets) {
			count += targets[target] ?? 0;
		}
	}
	return count;
}
