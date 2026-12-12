import { MarkdownView, TFile, type App } from 'obsidian';
import { stripSubpath } from './linkUtils';

/**
 * Snapshot the draft, its direct note links, and other open Markdown notes for
 * one run. Unless the full frontmatter is shared, a note linked only from the
 * draft's frontmatter (for example `client: "[[Secret client]]"`) is left out,
 * because that property itself is not sent.
 */
export function contextNotes(app: App, draftPath: string, fullFrontmatter = true): TFile[] {
	const notes = new Set<TFile>();
	const draft = app.vault.getAbstractFileByPath(draftPath);
	if (draft instanceof TFile) {
		notes.add(draft);
		const outgoing = app.metadataCache.resolvedLinks[draft.path] ?? {};
		const frontmatterOnly = fullFrontmatter ? new Set<string>() : frontmatterOnlyTargets(app, draft);
		for (const path of Object.keys(outgoing)) {
			if (frontmatterOnly.has(path)) continue;
			const linked = app.vault.getAbstractFileByPath(path);
			if (linked instanceof TFile && linked.extension.toLowerCase() === 'md') notes.add(linked);
		}
	}
	for (const leaf of app.workspace.getLeavesOfType('markdown')) {
		if (leaf.view instanceof MarkdownView && leaf.view.file) notes.add(leaf.view.file);
	}
	return [...notes];
}

function frontmatterOnlyTargets(app: App, draft: TFile): Set<string> {
	const cache = app.metadataCache.getFileCache?.(draft);
	const resolve = (link: string) =>
		app.metadataCache.getFirstLinkpathDest?.(stripSubpath(link), draft.path)?.path ?? null;
	const body = new Set<string>();
	for (const ref of [...(cache?.links ?? []), ...(cache?.embeds ?? [])]) {
		const path = resolve(ref.link);
		if (path) body.add(path);
	}
	const out = new Set<string>();
	for (const ref of cache?.frontmatterLinks ?? []) {
		const path = resolve(ref.link);
		if (path && !body.has(path)) out.add(path);
	}
	return out;
}
