import { tool } from 'ai';
import { z } from 'zod';
import { TFile, type App } from 'obsidian';
import { createAbortError } from '../../util/abort';
import { capExcerpt, redactFrontmatter, type ExcerptLimits } from '../contextLimits';
import { DEFAULT_SETTINGS } from '../../settingsModel';

const DEFAULT_LIMITS: ExcerptLimits = {
	maxExcerptChars: DEFAULT_SETTINGS.maxExcerptChars,
	fullFrontmatter: DEFAULT_SETTINGS.sendFullFrontmatter,
};

export function readNote(app: App, signal?: AbortSignal, limits: ExcerptLimits = DEFAULT_LIMITS) {
	return tool({
		description:
			'Read a slice of a vault note by 1-indexed line range. Use this to verify the contents of a note returned by search_vault before citing it. Long slices are cut short; the result\'s "to" is the last line actually returned.',
		inputSchema: z.object({
			path: z.string().describe('vault-relative markdown path'),
			from: z.number().int().positive().describe('1-indexed start line').default(1),
			to: z.number().int().positive().describe('1-indexed end line, inclusive').default(60),
		}),
		execute: async ({ path, from, to }) => {
			// Pre-abort: a cancelled run must not read the vault at all.
			if (signal?.aborted) throw createAbortError(signal);
			const file = app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) {
				return { ok: false, error: `Not a file: ${path}` };
			}
			if (file.extension.toLowerCase() !== 'md') return { ok: false, error: 'Expected a Markdown note.' };
			const content = await app.vault.cachedRead(file);
			// cachedRead yields, so the run may have been cancelled while we waited —
			// stop before slicing and returning content.
			if (signal?.aborted) throw createAbortError(signal);
			const lines = redactFrontmatter(content.split('\n'), limits.fullFrontmatter);
			const start = Math.max(1, Math.min(from, lines.length));
			const end = Math.max(start, Math.min(to, lines.length));
			const capped = capExcerpt(lines.slice(start - 1, end), limits.maxExcerptChars);
			const last = start + capped.lines.length - 1;
			return {
				ok: true,
				path,
				from: start,
				to: last,
				content: capped.lines.join('\n'),
				...(capped.truncated ? { truncated: true } : {}),
			};
		},
	});
}
