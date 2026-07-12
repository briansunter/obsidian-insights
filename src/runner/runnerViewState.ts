import { MarkdownView, type App } from 'obsidian';
import type { Insight } from '../types';
import { preferredMarkdownView } from '../ui/markdownView';

export function attachAnchors(insights: Insight[], noteText: string): Insight[] {
	const lines = noteText.split('\n');
	const now = Date.now();
	return insights.map((i) => {
		const baseId = i.id && i.id.length > 0 ? i.id : crypto.randomUUID();
		let anchor = '';
		if (i.source.kind === 'current-note') {
			const from = clamp(i.source.from, 1, lines.length);
			const to = clamp(i.source.to, from, lines.length);
			anchor = lines.slice(from - 1, to).join('\n');
		} else {
			anchor = i.currentAnchorText ?? '';
		}
		return {
			...i,
			id: baseId,
			originalAnchorText: i.originalAnchorText && i.originalAnchorText.length > 0 ? i.originalAnchorText : anchor,
			currentAnchorText: anchor,
			anchorDriftScore: 0,
			stale: false,
			createdAt: i.createdAt > 0 ? i.createdAt : now,
			lastTouchedAt: now,
			isNew: i.isNew ?? true,
		};
	});
}

export function resolveActiveNotePath(app: App): string | null {
	const view = preferredMarkdownView(app);
	if (view?.file) return view.file.path;
	return app.workspace.activeEditor?.file?.path ?? null;
}

export function editorTextForPath(app: App, path: string): string | null {
	const preferred = preferredMarkdownView(app);
	if (preferred?.file?.path === path) return preferred.editor.getValue();

	let text: string | null = null;
	app.workspace.iterateAllLeaves((leaf) => {
		if (text !== null) return;
		if (leaf.view instanceof MarkdownView && leaf.view.file?.path === path) {
			text = leaf.view.editor.getValue();
		}
	});
	return text;
}

function clamp(n: number, min: number, max: number): number {
	if (n < min) return min;
	if (n > max) return max;
	return n;
}
