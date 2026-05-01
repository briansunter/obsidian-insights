import { tool } from 'ai';
import { z } from 'zod';
import { TFile, type App } from 'obsidian';

interface BacklinksApi {
	getBacklinksForFile?: (file: TFile) => { data: Map<string, unknown[]> | Record<string, unknown[]> };
	resolvedLinks: Record<string, Record<string, number>>;
}

interface LinkPos {
	link?: string;
	position?: { start: { line: number }; end: { line: number } };
}

export function listBacklinks(app: App) {
	return tool({
		description:
			'List notes that link to a given vault path, with the surrounding line of each linkage. Reveals what the user has connected to this note from elsewhere.',
		parameters: z.object({
			path: z.string().describe('vault-relative markdown path'),
		}),
		execute: async ({ path }) => {
			const file = app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) {
				return { ok: false, error: `Not a file: ${path}` };
			}

			const cache = app.metadataCache as unknown as BacklinksApi;
			const sources = new Map<string, number>();

			try {
				if (typeof cache.getBacklinksForFile === 'function') {
					const result = cache.getBacklinksForFile(file);
					const data = result?.data;
					if (data instanceof Map) {
						data.forEach((refs, p) => {
							sources.set(p, Array.isArray(refs) ? refs.length : 1);
						});
					} else if (data && typeof data === 'object') {
						for (const [p, refs] of Object.entries(data)) {
							sources.set(p, Array.isArray(refs) ? refs.length : 1);
						}
					}
				}
			} catch {
				// fall through
			}

			if (sources.size === 0) {
				const links = cache.resolvedLinks ?? {};
				for (const [source, targets] of Object.entries(links)) {
					if (targets && typeof targets === 'object' && path in targets) {
						sources.set(source, targets[path] ?? 1);
					}
				}
			}

			const out: Array<{
				path: string;
				count: number;
				contexts: Array<{ from: number; to: number; text: string }>;
			}> = [];

			for (const [src, count] of sources) {
				const linkerFile = app.vault.getAbstractFileByPath(src);
				const contexts: Array<{ from: number; to: number; text: string }> = [];
				if (linkerFile instanceof TFile) {
					const linkerCache = app.metadataCache.getFileCache(linkerFile);
					const linkPositions: LinkPos[] = [
						...((linkerCache?.links ?? []) as LinkPos[]),
						...((linkerCache?.embeds ?? []) as LinkPos[]),
					].filter((lp) => pointsAtTarget(app, lp, src, path));
					try {
						const content = await app.vault.cachedRead(linkerFile);
						const lines = content.split('\n');
						for (const lp of linkPositions.slice(0, 3)) {
							const lineIdx = lp.position?.start.line ?? -1;
							if (lineIdx >= 0 && lineIdx < lines.length) {
								contexts.push({
									from: lineIdx + 1,
									to: lineIdx + 1,
									text: (lines[lineIdx] ?? '').slice(0, 200),
								});
							}
						}
					} catch {
						// ignore read failure for context
					}
				}
				out.push({ path: src, count, contexts });
			}

			out.sort((a, b) => b.count - a.count);
			return { ok: true, path, backlinks: out.slice(0, 20) };
		},
	});
}

function pointsAtTarget(app: App, link: LinkPos, sourcePath: string, targetPath: string): boolean {
	if (typeof link.link !== 'string') return false;
	const rawTarget = stripSubpath(link.link);
	const dest = app.metadataCache.getFirstLinkpathDest(rawTarget, sourcePath);
	return dest?.path === targetPath || rawTarget === targetPath;
}

function stripSubpath(link: string): string {
	const hash = link.indexOf('#');
	const pipe = link.indexOf('|');
	let end = link.length;
	if (hash >= 0) end = Math.min(end, hash);
	if (pipe >= 0) end = Math.min(end, pipe);
	return link.slice(0, end);
}
