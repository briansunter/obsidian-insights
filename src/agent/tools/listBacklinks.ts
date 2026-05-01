import { tool } from 'ai';
import { z } from 'zod';
import { TFile, type App } from 'obsidian';

interface BacklinksApi {
	getBacklinksForFile?: (file: TFile) => { data: Map<string, unknown[]> | Record<string, unknown[]> };
	resolvedLinks: Record<string, Record<string, number>>;
}

export function listBacklinks(app: App) {
	return tool({
		description: 'List notes that link to a given vault path. Useful to discover related notes the user has already connected.',
		parameters: z.object({
			path: z.string().describe('vault-relative markdown path'),
		}),
		execute: async ({ path }) => {
			const file = app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) {
				return { ok: false, error: `Not a file: ${path}` };
			}
			const cache = app.metadataCache as unknown as BacklinksApi;
			const out: { path: string; count: number }[] = [];
			try {
				if (typeof cache.getBacklinksForFile === 'function') {
					const result = cache.getBacklinksForFile(file);
					const data = result?.data;
					if (data instanceof Map) {
						data.forEach((refs, p) => {
							out.push({ path: p, count: Array.isArray(refs) ? refs.length : 1 });
						});
					} else if (data && typeof data === 'object') {
						for (const [p, refs] of Object.entries(data)) {
							out.push({ path: p, count: Array.isArray(refs) ? refs.length : 1 });
						}
					}
				}
			} catch {
				// fall through to resolvedLinks walk
			}
			if (out.length === 0) {
				const links = cache.resolvedLinks ?? {};
				for (const [source, targets] of Object.entries(links)) {
					if (targets && typeof targets === 'object' && path in targets) {
						out.push({ path: source, count: targets[path] ?? 1 });
					}
				}
			}
			out.sort((a, b) => b.count - a.count);
			return { ok: true, path, backlinks: out.slice(0, 20) };
		},
	});
}
