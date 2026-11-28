interface ElementOptions {
	cls?: string | string[];
	text?: string;
	attr?: Record<string, string>;
}

/** Create a jsdom subtree with the DOM helpers supplied by Obsidian. */
export function makeElement(tag = 'div', opts: ElementOptions = {}): HTMLElement {
	const el = document.createElement(tag);
	if (opts.cls) el.className = Array.isArray(opts.cls) ? opts.cls.join(' ') : opts.cls;
	if (opts.text !== undefined) el.textContent = opts.text;
	for (const [name, value] of Object.entries(opts.attr ?? {})) el.setAttribute(name, value);
	const child = (name: string, options?: ElementOptions) => el.appendChild(makeElement(name, options));
	Object.assign(el, {
		createEl: child,
		createDiv: (options?: ElementOptions) => child('div', options),
		createSpan: (options?: ElementOptions) => child('span', options),
		empty: () => el.replaceChildren(),
		setText: (text: string) => { el.textContent = text; },
		setAttr: (name: string, value: string) => el.setAttribute(name, value),
		addClass: (...names: string[]) => el.classList.add(...names),
		removeClass: (...names: string[]) => el.classList.remove(...names),
		hasClass: (name: string) => el.classList.contains(name),
		toggleClass: (name: string, enabled: boolean) => el.classList.toggle(name, enabled),
	});
	return el;
}
