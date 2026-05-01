import { tool } from 'ai';
import { z } from 'zod';
import { TFile, type App } from 'obsidian';

interface LinkLike {
	link: string;
	displayText?: string;
	position?: { start: { line: number; col: number }; end: { line: number; col: number } };
}

export function listOutgoingLinks(app: App) {
	return tool({
		description:
			'List wikilinks and embeds the note at `path` makes to other vault notes. Reveals what the user has already cross-referenced from this note. Includes unresolved links (notes that don\'t exist yet but were intended).',
		parameters: z.object({
			path: z.string().describe('vault-relative markdown path'),
		}),
		execute: async ({ path }) => {
			const file = app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) {
				return { ok: false, error: `Not a file: ${path}` };
			}
			const cache = app.metadataCache.getFileCache(file);
			const out: Array<{
				target: string;
				display: string;
				kind: 'link' | 'embed';
				from: number;
				to: number;
				resolved: boolean;
			}> = [];

			const links: LinkLike[] = (cache?.links ?? []) as LinkLike[];
			const embeds: LinkLike[] = (cache?.embeds ?? []) as LinkLike[];

			const collect = (entries: LinkLike[], kind: 'link' | 'embed') => {
				for (const l of entries) {
					const dest = app.metadataCache.getFirstLinkpathDest(stripSubpath(l.link), path);
					const target = dest?.path ?? l.link;
					const fromLine = (l.position?.start.line ?? 0) + 1;
					const toLine = (l.position?.end.line ?? l.position?.start.line ?? 0) + 1;
					out.push({
						target,
						display: l.displayText ?? l.link,
						kind,
						from: fromLine,
						to: toLine,
						resolved: !!dest,
					});
				}
			};

			collect(links, 'link');
			collect(embeds, 'embed');

			return { ok: true, path, links: out };
		},
	});
}

function stripSubpath(link: string): string {
	const hash = link.indexOf('#');
	const pipe = link.indexOf('|');
	let end = link.length;
	if (hash >= 0) end = Math.min(end, hash);
	if (pipe >= 0) end = Math.min(end, pipe);
	return link.slice(0, end);
}
