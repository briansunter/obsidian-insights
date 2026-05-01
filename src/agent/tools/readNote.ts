import { tool } from 'ai';
import { z } from 'zod';
import { TFile, type App } from 'obsidian';

export function readNote(app: App) {
	return tool({
		description:
			'Read a slice of a vault note by 1-indexed line range. Use this to verify the contents of a note returned by search_vault before citing it.',
		parameters: z.object({
			path: z.string().describe('vault-relative markdown path'),
			from: z.number().int().positive().describe('1-indexed start line').default(1),
			to: z.number().int().positive().describe('1-indexed end line, inclusive').default(60),
		}),
		execute: async ({ path, from, to }) => {
			const file = app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) {
				return { ok: false, error: `Not a file: ${path}` };
			}
			const content = await app.vault.cachedRead(file);
			const lines = content.split('\n');
			const start = Math.max(1, Math.min(from, lines.length));
			const end = Math.max(start, Math.min(to, lines.length));
			const slice = lines.slice(start - 1, end).join('\n');
			return { ok: true, path, from: start, to: end, content: slice };
		},
	});
}
