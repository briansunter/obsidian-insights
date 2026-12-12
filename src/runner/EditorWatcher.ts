import { MarkdownView, type App, type Workspace } from 'obsidian';
import { debounce } from '../util/debounce';
import type { InsightsSettings } from '../settings';

export interface EditorWatcherDeps {
	app: App;
	getSettings: () => InsightsSettings;
	onLeaveNote?: () => void;
	onTrigger: (reason: 'edit' | 'leaf-change' | 'manual') => void;
}

export class EditorWatcher {
	private deps: EditorWatcherDeps;
	private debounced: ReturnType<typeof debounce<['edit']>>;
	private lastContent: string | null = null;
	// The note lastContent belongs to. Kept across a detour through a
	// non-Markdown leaf (such as the Insights sidebar) so returning to the same
	// note and typing one character does not count as a whole-note change.
	private lastContentPath: string | null = null;
	private lastNotePath: string | null = null;
	private disposers: Array<() => void> = [];
	private started = false;

	constructor(deps: EditorWatcherDeps) {
		this.deps = deps;
		this.debounced = debounce(() => this.emitEdit(), this.deps.getSettings().debounceMs);
	}

	start(): void {
		// Idempotent: a repeated start() must not stack duplicate workspace
		// listeners, which would double-fire every edit / leaf-change trigger.
		if (this.started) return;
		this.started = true;
		const workspace = this.deps.app.workspace;
		this.bindEditor(workspace);
		this.bindLeaf(workspace);
	}

	stop(): void {
		// Cancel any pending edit debounce and detach both workspace listeners.
		this.debounced.cancel();
		this.disposers.forEach((d) => d());
		this.disposers = [];
		// Reset the note baseline so a subsequent start() treats the current
		// note as fresh instead of suppressing it as a duplicate leaf change.
		this.lastNotePath = null;
		this.lastContent = null;
		this.lastContentPath = null;
		this.started = false;
	}

	rebuildDebounce(): void {
		this.debounced.cancel();
		this.debounced = debounce(() => this.emitEdit(), this.deps.getSettings().debounceMs);
	}

	private bindEditor(workspace: Workspace): void {
		const ref = workspace.on('editor-change', (_editor, info) => {
			const view = workspace.getActiveViewOfType(MarkdownView);
			if (!view?.file || (info?.file && info.file.path !== view.file.path)) return;
			this.debounced.cancel();
			if (this.lastNotePath !== view.file.path) this.selectNote(view.file.path);
			const settings = this.deps.getSettings();
			if (!settings.autoRun || settings.paused) return;
			const content = view.editor.getValue();
			if (content.length < settings.minNoteChars || content === this.lastContent) return;
			const delta = this.lastContent === null ? content.length : changedCharCount(this.lastContent, content);
			if (delta >= settings.minDelta) this.debounced('edit');
		});
		this.disposers.push(() => workspace.offref(ref));
	}

	private emitEdit(): void {
		const settings = this.deps.getSettings();
		const view = this.deps.app.workspace.getActiveViewOfType(MarkdownView);
		if (!settings.autoRun || settings.paused || !view?.file || view.file.path !== this.lastNotePath) return;
		this.lastContent = view.editor.getValue();
		this.lastContentPath = view.file.path;
		this.deps.onTrigger('edit');
	}

	private selectNote(path: string | null): void {
		if (path === this.lastNotePath) return;
		this.debounced.cancel();
		if (path !== null && path !== this.lastContentPath) {
			this.lastContent = null;
			this.lastContentPath = null;
		}
		this.lastNotePath = path;
		if (path) this.deps.onTrigger('leaf-change');
		else this.deps.onLeaveNote?.();
	}

	private bindLeaf(workspace: Workspace): void {
		const ref = workspace.on('active-leaf-change', (leaf) => {
			const view = leaf?.view;
			this.selectNote(view instanceof MarkdownView ? view.file?.path ?? null : null);
		});
		const selectActive = () => this.selectNote(workspace.getActiveViewOfType(MarkdownView)?.file?.path ?? null);
		const fileRef = workspace.on('file-open', selectActive);
		this.disposers.push(() => workspace.offref(ref), () => workspace.offref(fileRef));
		selectActive();
	}

}

function changedCharCount(prev: string, next: string): number {
	if (prev === next) return 0;
	let prefix = 0;
	const minLength = Math.min(prev.length, next.length);
	while (prefix < minLength && prev.charCodeAt(prefix) === next.charCodeAt(prefix)) {
		prefix++;
	}

	let suffix = 0;
	while (
		suffix < minLength - prefix &&
		prev.charCodeAt(prev.length - 1 - suffix) === next.charCodeAt(next.length - 1 - suffix)
	) {
		suffix++;
	}

	return Math.max(prev.length - prefix - suffix, next.length - prefix - suffix);
}
