import { MarkdownView, TFile, type App } from 'obsidian';

/** Snapshot the draft, its direct note links, and other open Markdown notes for one run. */
export function contextNotes(app: App, draftPath: string): TFile[] {
	const notes = new Set<TFile>();
	const draft = app.vault.getAbstractFileByPath(draftPath);
	if (draft instanceof TFile) {
		notes.add(draft);
		const outgoing = app.metadataCache.resolvedLinks[draft.path] ?? {};
		for (const path of Object.keys(outgoing)) {
			const linked = app.vault.getAbstractFileByPath(path);
			if (linked instanceof TFile && linked.extension.toLowerCase() === 'md') notes.add(linked);
		}
	}
	for (const leaf of app.workspace.getLeavesOfType('markdown')) {
		if (leaf.view instanceof MarkdownView && leaf.view.file) notes.add(leaf.view.file);
	}
	return [...notes];
}
