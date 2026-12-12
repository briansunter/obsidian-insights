import { tool } from 'ai';
import { z } from 'zod';
import { TFile, type App } from 'obsidian';
import { createAbortError, isAbortError } from '../../util/abort';
import { stripSubpath } from './linkUtils';
import { redactFrontmatter } from '../contextLimits';


interface LinkPos {
	link?: string;
	position?: { start: { line: number }; end: { line: number } };
}

export function listBacklinks(app: App, getFiles: () => TFile[], signal?: AbortSignal, fullFrontmatter = false) {
	return tool({
		description:
			'List notes that link to a given vault path, with the surrounding line of each linkage. Reveals what the user has connected to this note from elsewhere.',
		inputSchema: z.object({
			path: z.string().describe('vault-relative markdown path'),
		}),
		execute: async ({ path }) => {
			// Pre-abort: a cancelled run must not scan backlinks at all.
			if (signal?.aborted) throw createAbortError(signal);
			const file = app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) {
				return { ok: false, error: `Not a file: ${path}` };
			}

			const cache = app.metadataCache;
			const sources = new Map<string, number>();

			for (const source of getFiles()) {
				const count = cache.resolvedLinks?.[source.path]?.[path] ?? 0;
				if (count) sources.set(source.path, count);
			}

			const out: Array<{
				path: string;
				count: number;
				contexts: Array<{ from: number; to: number; text: string }>;
			}> = [];

			for (const [src, count] of sources) {
				// Check before each per-source async read so a cancellation between
				// sources stops the scan without reading the next linker file.
				if (signal?.aborted) throw createAbortError(signal);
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
						// Re-check after the await: cachedRead yields, so the signal may
						// have fired while we waited — stop before extracting context.
						if (signal?.aborted) throw createAbortError(signal);
						const lines = redactFrontmatter(content.split('\n'), fullFrontmatter);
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
					} catch (err) {
						// Cancellation must propagate, not be swallowed as a benign read
						// failure — a cancelled scan should not return partial context.
						if (isAbortError(err)) throw err;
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

