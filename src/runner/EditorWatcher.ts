import { MarkdownView, type App, type Workspace } from 'obsidian';
import { debounce } from '../util/debounce';
import { fnv1a } from '../util/hash';
import type { InsightsSettings } from '../settings';

export interface EditorWatcherDeps {
	app: App;
	getSettings: () => InsightsSettings;
	onTrigger: (reason: 'edit' | 'leaf-change' | 'manual') => void;
}

export class EditorWatcher {
	private deps: EditorWatcherDeps;
	private debounced: ReturnType<typeof debounce<['edit']>>;
	private lastHash: string | null = null;
	private lastContent: string | null = null;
	private lastNotePath: string | null = null;
	private disposers: Array<() => void> = [];

	constructor(deps: EditorWatcherDeps) {
		this.deps = deps;
		this.debounced = debounce((_: 'edit') => this.deps.onTrigger('edit'), this.deps.getSettings().debounceMs);
	}

	start(): void {
		const workspace = this.deps.app.workspace;
		this.bindEditor(workspace);
		this.bindLeaf(workspace);
	}

	stop(): void {
		this.debounced.cancel();
		this.disposers.forEach((d) => d());
		this.disposers = [];
	}

	rebuildDebounce(): void {
		this.debounced.cancel();
		this.debounced = debounce((_: 'edit') => this.deps.onTrigger('edit'), this.deps.getSettings().debounceMs);
	}

	triggerNow(): void {
		this.debounced.cancel();
		this.deps.onTrigger('manual');
	}

	private bindEditor(workspace: Workspace): void {
		const ref = workspace.on('editor-change', (_editor, info) => {
			const settings = this.deps.getSettings();
			if (!settings.autoRun) return;
			if (settings.paused) return;
			const view = workspace.getActiveViewOfType(MarkdownView);
			if (!view) return;

			const file = info?.file ?? view.file;
			if (!file) return;
			const content = view.editor.getValue();
			if (content.length < settings.minNoteChars) return;

			if (file.path !== this.lastNotePath) {
				this.lastNotePath = file.path;
				this.lastHash = null;
				this.lastContent = null;
			}

			const hash = fnv1a(content);
			if (hash === this.lastHash) return;
			const changedChars = this.lastContent === null
				? content.length
				: changedCharCount(this.lastContent, content);
			if (changedChars < settings.minDelta) return;

			this.lastHash = hash;
			this.lastContent = content;
			this.debounced('edit');
		});
		this.disposers.push(() => workspace.offref(ref));
	}

	private bindLeaf(workspace: Workspace): void {
		const ref = workspace.on('active-leaf-change', (leaf) => {
			const view = leaf?.view instanceof MarkdownView ? leaf.view : null;
			const path = view?.file?.path ?? null;
			if (path === null) return;
			if (path === this.lastNotePath) return;
			this.lastNotePath = path;
			this.lastHash = null;
			this.lastContent = null;
			this.debounced.cancel();
			this.deps.onTrigger('leaf-change');
		});
		this.disposers.push(() => workspace.offref(ref));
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
