// Minimal Obsidian API mock for test environments

export class Component {
	private children: Component[] = [];
	registerDomEvent(_el: EventTarget, _type: string, _handler: EventListener): void {}
	register(_fn: () => void): void {}
	addChild<T extends Component>(child: T): T {
		this.children.push(child);
		return child;
	}
	removeChild<T extends Component>(child: T): T {
		this.children = this.children.filter((c) => c !== child);
		return child;
	}
	onload(): void {}
	onunload(): void {}
	load(): void { this.onload(); }
	unload(): void { this.onunload(); }
}

export class ItemView extends Component {
	containerEl = mockEl('div');
	contentEl = mockEl('div');
	getViewType(): string { return ''; }
	getDisplayText(): string { return ''; }
	getIcon(): string { return ''; }
}

export class Plugin extends Component {}

export class PluginSettingTab {
	containerEl = mockEl('div');
	constructor(public app: App, public plugin: Plugin) {}
	display(): void {}
	hide(): void {}
}

export class Setting {
	settingEl = mockEl('div');
	nameEl = mockEl('div');
	descEl = mockEl('div');
	controlEl = mockEl('div');
	constructor(containerEl: HTMLElement) { containerEl.appendChild(this.settingEl); }
	setName(_name: string): this { return this; }
	setDesc(_desc: string): this { return this; }
	addText(_cb: (text: TextComponent) => void): this { _cb(new TextComponent()); return this; }
	addToggle(_cb: (toggle: ToggleComponent) => void): this { _cb(new ToggleComponent()); return this; }
	addDropdown(_cb: (dd: DropdownComponent) => void): this { _cb(new DropdownComponent()); return this; }
	addSlider(_cb: (sl: SliderComponent) => void): this { _cb(new SliderComponent()); return this; }
}

export class TextComponent {
	inputEl = mockEl('input');
	setValue(_v: string): this { return this; }
	getValue(): string { return this.inputEl.value; }
	setPlaceholder(_p: string): this { return this; }
	onChange(_cb: (value: string) => void): this { return this; }
}

export class ToggleComponent {
	toggleEl = mockEl('div');
	setValue(_v: boolean): this { return this; }
	getValue(): boolean { return false; }
	onChange(_cb: (value: boolean) => void): this { return this; }
}

export class DropdownComponent {
	selectEl = mockEl('select');
	addOption(_value: string, _display: string): this { return this; }
	setValue(_v: string): this { return this; }
	getValue(): string { return this.selectEl.value; }
	onChange(_cb: (value: string) => void): this { return this; }
}

export class SliderComponent {
	sliderEl = mockEl('input');
	setLimits(_min: number, _max: number, _step: number): this { return this; }
	setValue(_v: number): this { return this; }
	getValue(): number { return 0; }
	onChange(_cb: (value: number) => void): this { return this; }
	setDynamicTooltip(): this { return this; }
}

export class Notice {
	constructor(_message: string) {}
}

export class MarkdownRenderer {
	static async render(_app: App, source: string, el: HTMLElement, _path: string, _component: Component): Promise<void> {
		// eslint-disable-next-line @microsoft/sdl/no-inner-html
		el.innerHTML = source;
	}
	static async renderMarkdown(_source: string, el: HTMLElement, _path: string, _component: Component): Promise<void> {
		// eslint-disable-next-line @microsoft/sdl/no-inner-html
		el.innerHTML = _source;
	}
}

export class TFile {
	path: string;
	name: string;
	basename: string;
	extension: string;
	stat: { size: number; mtime: number; ctime: number };
	parent: null = null;
	vault: null = null;
	constructor(path: string, size = 100, mtime = Date.now()) {
		this.path = path;
		this.name = path.split('/').pop() ?? path;
		this.basename = this.name.replace(/\.[^.]+$/, '');
		this.extension = this.name.includes('.') ? this.name.split('.').pop()! : '';
		this.stat = { size, mtime, ctime: mtime };
	}
}

export class TFolder {
	path: string;
	name: string;
	children: (TFile | TFolder)[] = [];
	parent: null = null;
	constructor(path: string) {
		this.path = path;
		this.name = path.split('/').pop() ?? path;
	}
}

export class Vault {
	private files = new Map<string, { file: TFile; content: string }>();

	setFile(path: string, content: string, size?: number, mtime?: number): TFile {
		const file = new TFile(path, size ?? content.length, mtime);
		this.files.set(path, { file, content });
		return file;
	}

	getMarkdownFiles(): TFile[] {
		return [...this.files.values()]
			.filter((f) => f.file.path.endsWith('.md'))
			.map((f) => f.file);
	}

	getAbstractFileByPath(path: string): TFile | TFolder | null {
		return this.files.get(path)?.file ?? null;
	}

	async cachedRead(file: TFile): Promise<string> {
		const entry = this.files.get(file.path);
		if (!entry) throw new Error(`File not found: ${file.path}`);
		return entry.content;
	}

	async read(file: TFile): Promise<string> {
		return this.cachedRead(file);
	}

	async modify(file: TFile, data: string): Promise<void> {
		const entry = this.files.get(file.path);
		if (entry) entry.content = data;
	}
}

export class MetadataCache {
	private caches = new Map<string, CachedMetadata>();

	setCache(path: string, cache: CachedMetadata): void {
		this.caches.set(path, cache);
	}

	getFileCache(file: TFile): CachedMetadata | null {
		return this.caches.get(file.path) ?? null;
	}
}

export interface CachedMetadata {
	headings?: Array<{ heading: string; level: number }>;
	tags?: Array<{ tag: string; position: { start: { line: number; col: number }; end: { line: number; col: number } } }>;
	frontmatter?: Record<string, unknown>;
}

export class App {
	vault = new Vault();
	metadataCache = new MetadataCache();
	workspace = new Workspace();
}

// Minimal stand-ins for the obsidian workspace-parent hierarchy. The mock's
// getMostRecentLeaf ignores its `root` argument (it returns a configurable
// leaf); these exist so workspace.rootSplit is a real, assignable value.
export class WorkspaceParent {}

export class WorkspaceRoot extends WorkspaceParent {}

export class Workspace {
	// Mirrors `Workspace.rootSplit`. getMostRecentLeaf scopes to this in source.
	rootSplit: WorkspaceRoot = new WorkspaceRoot();
	// Mirrors `Workspace.activeEditor`. Tests assign a MarkdownView (or null).
	activeEditor: MarkdownView | null = null;
	private activeView: MarkdownView | null = null;
	private mostRecentLeaf: WorkspaceLeaf | null = null;
	private leaves: WorkspaceLeaf[] = [];
	// Records the last `root` arg passed to getMostRecentLeaf, so tests can
	// assert the source scopes the fallback to workspace.rootSplit.
	mostRecentLeafRoot: WorkspaceParent | null = null;
	// Registered event handlers, keyed by event name. The real Workspace is not
	// an EventEmitter tests can pump, so the mock stores handlers itself and
	// exposes `emit` as a test hook to dispatch them (in registration order).
	private handlers = new Map<string, Array<{ ref: EventRef; handler: (...args: unknown[]) => void }>>();
	private nextRefId = 1;
	// Captured onLayoutReady callback. Real Obsidian fires it once layout is ready
	// (immediately if already ready); the mock never auto-fires so tests can drive
	// it after building lifecycle state (e.g. after the plugin unloads).
	private layoutReadyCallback: (() => void) | null = null;

	/** Test hook: the view getActiveViewOfType returns (null = nothing focused). */
	setActiveView(view: MarkdownView | null): void {
		this.activeView = view;
	}
	getActiveViewOfType<T>(_type: new (...args: unknown[]) => T): T | null {
		return this.activeView as T | null;
	}
	/** Test hook: the leaf getMostRecentLeaf returns. */
	setMostRecentLeaf(leaf: WorkspaceLeaf | null): void {
		this.mostRecentLeaf = leaf;
	}
	/** Test hook: leaves iterateAllLeaves surfaces (defaults to empty = no-op). */
	setLeaves(leaves: WorkspaceLeaf[]): void {
		this.leaves = leaves;
	}
	getMostRecentLeaf(root?: WorkspaceParent): WorkspaceLeaf | null {
		this.mostRecentLeafRoot = root ?? null;
		return this.mostRecentLeaf;
	}
	getLeavesOfType(_type: string): WorkspaceLeaf[] {
		return [];
	}
	getRightLeaf(_create: boolean): WorkspaceLeaf | null {
		return null;
	}
	revealLeaf(_leaf: WorkspaceLeaf): void {}
	iterateAllLeaves(callback: (leaf: WorkspaceLeaf) => void): void {
		for (const leaf of this.leaves) callback(leaf);
	}
	onLayoutReady(callback: () => void): EventRef {
		this.layoutReadyCallback = callback;
		return { id: this.nextRefId++ };
	}
	/** Test hook: fire the captured onLayoutReady callback, if any. */
	fireLayoutReady(): void {
		this.layoutReadyCallback?.();
	}
	on(event: string, handler: (...args: unknown[]) => void): EventRef {
		const ref: EventRef = { id: this.nextRefId++ };
		let list = this.handlers.get(event);
		if (!list) {
			list = [];
			this.handlers.set(event, list);
		}
		list.push({ ref, handler });
		return ref;
	}
	off(_event: string, _handler: (...args: unknown[]) => void): void {}
	offref(ref: EventRef): void {
		for (const list of this.handlers.values()) {
			const idx = list.findIndex((entry) => entry.ref.id === ref.id);
			if (idx >= 0) {
				list.splice(idx, 1);
				break;
			}
		}
	}
	/** Test hook: dispatch a registered event to its handlers, in registration order. */
	emit(event: string, ...args: unknown[]): void {
		const list = this.handlers.get(event);
		if (!list) return;
		for (const { handler } of list) handler(...args);
	}
}

export class WorkspaceLeaf {
	view: ItemView | null = null;
	setViewState(_state: unknown): Promise<void> { return Promise.resolve(); }
}

export interface EventRef { id: number; }

export class MarkdownView extends ItemView {
	editor = {
		getValue: (): string => '',
		setValue: (_val: string): void => {},
		getLine: (_n: number): string => '',
		lineCount: (): number => 0,
		getCursor: (): { line: number; ch: number } => ({ line: 0, ch: 0 }),
		replaceRange: (_replacement: string, _from: { line: number; ch: number }, _to: { line: number; ch: number }): void => {},
		transaction: (_changes: unknown): void => {},
	};
	file: TFile | null = null;
	getViewType(): string { return 'markdown'; }
	getDisplayText(): string { return this.file?.basename ?? ''; }
}

// Helper to create mock HTMLElements with Obsidian extension methods
function mockEl<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
	if (typeof document !== 'undefined') {
		const el = document.createElement(tag);
		addObsidianMethods(el);
		return el;
	}
	// Minimal stub when document is not available (Node env)
	return createNodeStub(tag) as HTMLElementTagNameMap[K];
}

function createNodeStub(tag: string): HTMLElement {
	const childNodes: HTMLElement[] = [];
	const el = {
		tagName: tag.toUpperCase(),
		children: childNodes,
		classList: { add: () => {}, remove: () => {}, contains: () => false, toggle: () => {} },
		dataset: {} as DOMStringMap,
		style: {} as CSSStyleDeclaration,
		innerHTML: '',
		textContent: '',
		addEventListener: () => {},
		removeEventListener: () => {},
		appendChild: (child: HTMLElement) => { childNodes.push(child); return child; },
		setAttribute: () => {},
		getAttribute: () => null,
		hasAttribute: () => false,
		removeAttribute: () => {},
		createDiv: (opts?: CreateElOpts) => createNodeStubWithOpts('div', opts),
		createEl: (tag: string, opts?: CreateElOpts) => createNodeStubWithOpts(tag, opts),
		createSpan: (opts?: CreateElOpts) => createNodeStubWithOpts('span', opts),
		empty: () => { childNodes.length = 0; el.innerHTML = ''; },
		setText: (text: string) => { el.textContent = text; },
		addClass: (cls: string) => { el.classList.add(cls); },
		removeClass: (cls: string) => { el.classList.remove(cls); },
		toggleClass: (cls: string, value: boolean) => { el.classList.toggle(cls, value); },
		hasClass: (cls: string) => el.classList.contains(cls),
	} as unknown as HTMLElement;
	return el;
}

function createNodeStubWithOpts(tag: string, opts?: CreateElOpts): HTMLElement {
	const el = createNodeStub(tag);
	if (opts?.cls) {
		const classes = typeof opts.cls === 'string' ? opts.cls.split(' ') : opts.cls;
		for (const cls of classes) el.classList.add(cls);
	}
	if (opts?.text) el.textContent = opts.text;
	if (opts?.attr) {
		for (const [k, v] of Object.entries(opts.attr)) {
			(el as unknown as Record<string, string>)[k] = String(v);
		}
	}
	return el;
}

interface CreateElOpts {
	cls?: string | string[];
	text?: string;
	attr?: Record<string, string | number | boolean>;
}

function addObsidianMethods(el: HTMLElement): void {
	const proto = el as unknown as Record<string, unknown>;
	proto['createDiv'] = (opts?: CreateElOpts) => {
		const child = mockEl('div');
		if (opts?.cls) {
			const classes = typeof opts.cls === 'string' ? opts.cls.split(' ') : opts.cls;
			for (const cls of classes) child.classList.add(cls);
		}
		if (opts?.text) child.textContent = opts.text;
		el.appendChild(child);
		return child;
	};
	proto['createEl'] = (tag: string, opts?: CreateElOpts) => {
		const child = document.createElement(tag as keyof HTMLElementTagNameMap);
		addObsidianMethods(child);
		if (opts?.cls) {
			const classes = typeof opts.cls === 'string' ? opts.cls.split(' ') : opts.cls;
			for (const cls of classes) child.classList.add(cls);
		}
		if (opts?.text) child.textContent = opts.text;
		if (opts?.attr) {
			for (const [k, v] of Object.entries(opts.attr)) child.setAttribute(k, String(v));
		}
		el.appendChild(child);
		return child;
	};
	proto['createSpan'] = (opts?: CreateElOpts) => (proto['createEl'] as (tag: string, opts?: CreateElOpts) => HTMLElement)('span', opts);
	proto['empty'] = () => { while (el.firstChild) el.removeChild(el.firstChild); };
	proto['setText'] = (text: string) => { el.textContent = text; };
	proto['addClass'] = (cls: string) => el.classList.add(cls);
	proto['removeClass'] = (cls: string) => el.classList.remove(cls);
	proto['toggleClass'] = (cls: string, value: boolean) => el.classList.toggle(cls, value);
	proto['hasClass'] = (cls: string) => el.classList.contains(cls);
}
