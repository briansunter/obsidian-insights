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
	private lastLength = 0;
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
			const view = workspace.getActiveViewOfType(MarkdownView);
			if (!view) return;

			const file = info?.file ?? view.file;
			if (!file) return;
			const content = view.editor.getValue();
			if (content.length < settings.minNoteChars) return;

			if (file.path !== this.lastNotePath) {
				this.lastNotePath = file.path;
				this.lastHash = null;
				this.lastLength = 0;
			}

			const hash = fnv1a(content);
			if (hash === this.lastHash) return;
			if (Math.abs(content.length - this.lastLength) < settings.minDelta) return;

			this.lastHash = hash;
			this.lastLength = content.length;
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
			this.lastLength = 0;
			this.debounced.cancel();
			this.deps.onTrigger('leaf-change');
		});
		this.disposers.push(() => workspace.offref(ref));
	}
}
