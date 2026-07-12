// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { App } from 'obsidian';
import InsightsPlugin from '../../src/main';

/**
 * Lifecycle-guard regression for the onLayoutReady race.
 *
 * Workspace.onLayoutReady returns no unregister handle. If the plugin unloads
 * before layout readiness, the late callback would otherwise call
 * watcher.start() after teardown and re-bind workspace listeners nothing ever
 * removes (a leak). The plugin holds a private `active` guard, set true at the
 * top of onload() and flipped false by onunload() and each registered cleanup
 * callback before they stop the watcher / abort the runner; the late callback
 * no-ops once inactive.
 *
 * The mock Plugin is bare (no loadData / addRibbonIcon / addCommand /
 * registerView / addSettingTab) and Component.register is a no-op, so the test
 * stubs the Plugin surface the mock omits and drives teardown through
 * onunload(). The mock Workspace captures (never auto-fires) the onLayoutReady
 * callback via fireLayoutReady(), letting us fire it after building post-unload
 * state — the exact window the leak lives in.
 */
interface MockWorkspace {
	fireLayoutReady(): void;
}

/** The Plugin base-class surface the mock omits; stubbed per-instance. */
interface MockPluginSurface {
	app: unknown;
	loadData: () => Promise<unknown>;
	addRibbonIcon: (...args: unknown[]) => void;
	addCommand: (...args: unknown[]) => void;
	addSettingTab: (...args: unknown[]) => void;
	registerView: (...args: unknown[]) => void;
}

function makePlugin(): InsightsPlugin {
	const app = new App();
	const plugin = new InsightsPlugin(app as never, { id: 'insights' } as never);
	const mock = plugin as unknown as MockPluginSurface;
	mock.app = app;
	// loadData is the only async surface onload awaits; return empty saved data
	// so normalizeSettings yields the defaults.
	mock.loadData = async () => ({});
	// The mock Plugin omits these; stub to no-ops so onload completes its setup.
	mock.addRibbonIcon = () => {};
	mock.addCommand = () => {};
	mock.addSettingTab = () => {};
	mock.registerView = () => {};
	return plugin;
}

function workspaceOf(plugin: InsightsPlugin): MockWorkspace {
	return (plugin as unknown as { app: { workspace: MockWorkspace } }).app.workspace;
}

describe('InsightsPlugin lifecycle guard', () => {
	let plugin: InsightsPlugin;
	let workspace: MockWorkspace;

	beforeEach(() => {
		plugin = makePlugin();
		workspace = workspaceOf(plugin);
	});

	it('starts the watcher when layout becomes ready while active', async () => {
		await plugin.onload();
		const startSpy = vi.spyOn(plugin.watcher, 'start');

		workspace.fireLayoutReady();

		// Normal startup is preserved: the ready callback still arms the watcher.
		expect(startSpy).toHaveBeenCalledTimes(1);
		plugin.watcher.stop();
	});

	it('does not start the watcher if unloaded before layout readiness (no leak)', async () => {
		await plugin.onload();
		// Torn down before layout ever becomes ready. The mock's register() is a
		// no-op, so watcher.stop() never runs and start() has never been called
		// (started === false): without the guard the late callback WOULD re-bind
		// listeners here. The guard must short-circuit it.
		plugin.unload();

		const startSpy = vi.spyOn(plugin.watcher, 'start');
		workspace.fireLayoutReady();

		expect(startSpy).not.toHaveBeenCalled();
	});

	it('aborts setup if unloaded while awaiting loadSettings', async () => {
		// loadData resolves only after we unload mid-await, simulating a teardown
		// during the settings load. onload must notice and stop setup entirely.
		const mock = plugin as unknown as MockPluginSurface;
		let resolveLoad!: (value: unknown) => void;
		mock.loadData = () => new Promise((resolve) => { resolveLoad = resolve; });

		const onloadPromise = plugin.onload();
		plugin.unload(); // active -> false during the await
		resolveLoad({}); // now loadSettings resumes
		await onloadPromise;

		// Setup stopped before constructing the watcher / arming onLayoutReady.
		expect((plugin as unknown as { watcher?: unknown }).watcher).toBeUndefined();
		// Firing layout-ready is a no-op: no callback was ever armed.
		expect(() => workspace.fireLayoutReady()).not.toThrow();
	});
});
