import { describe, it, expect, vi } from 'vitest';
import { App } from 'obsidian';
import InsightsPlugin from '../../src/main';
import { InsightsStore } from '../../src/runner/InsightsStore';

/**
 * Transactional settings persistence. saveSettings() must be all-or-nothing:
 *
 *  - Success: await saveData, record a fresh rollback snapshot, then refresh the
 *    store exactly once so an open InsightsView — which derives status/body/
 *    footer from settings yet only re-renders on store notifications — reflects
 *    the saved provider/model/auto-run/max-insights.
 *  - Failure: saveData rejected, so nothing reached disk. Restore this.settings
 *    from the last successful snapshot, refresh once so an open view observes
 *    the rollback, and rethrow the original error. The failed candidate must not
 *    survive in memory.
 *
 * The mock Plugin (tests/__mocks__/obsidian.ts) is bare — no saveData/loadData —
 * so the fixture stubs both per-instance and wires a real InsightsStore, mirroring
 * the MockPluginSurface convention in main.lifecycle.test.ts. loadSettings()
 * populates the private rollback snapshot the same way production does, so no
 * private-field cast is needed.
 */
async function makePlugin(): Promise<InsightsPlugin> {
	const plugin = new InsightsPlugin(new App() as never, { id: 'insights' } as never);
	// loadData is omitted by the mock Plugin; stub it per-instance so loadSettings
	// initializes this.settings and the rollback snapshot exactly as production does.
	(plugin as unknown as { loadData: () => Promise<unknown> }).loadData = async () => ({});
	plugin.store = new InsightsStore();
	await plugin.loadSettings();
	return plugin;
}

function stubSaveData(
	plugin: InsightsPlugin,
	impl: (data: unknown) => Promise<void>,
) {
	const fn = vi.fn(impl);
	(plugin as unknown as { saveData: typeof fn }).saveData = fn;
	return fn;
}

describe('InsightsPlugin.saveSettings transactional persistence', () => {
	it('refreshes the store once after a successful save', async () => {
		const plugin = await makePlugin();
		const saveData = stubSaveData(plugin, async () => {});
		const refreshSpy = vi.spyOn(plugin.store, 'refresh');

		await plugin.saveSettings();

		// Persistence succeeded, and exactly one store update is emitted so an
		// open sidebar re-renders the newly saved settings.
		expect(saveData).toHaveBeenCalledTimes(1);
		expect(refreshSpy).toHaveBeenCalledTimes(1);
	});

	it('restores the previous settings and refreshes once when saveData rejects', async () => {
		const plugin = await makePlugin();
		const saveData = stubSaveData(plugin, async () => {
			throw new Error('disk full');
		});
		const refreshSpy = vi.spyOn(plugin.store, 'refresh');

		// Mutate settings before a failing save. The rollback must discard this
		// candidate and restore the last successfully persisted state.
		expect(plugin.settings.paused).toBe(false);
		plugin.settings.paused = true;
		plugin.settings.enabledCategories.improvement = false;
		plugin.settings.categoryTargets.improvement = 5;

		// A failed save propagates, rolls back in-memory settings, and refreshes
		// once so an open sidebar observes the revert.
		await expect(plugin.saveSettings()).rejects.toThrow('disk full');

		expect(saveData).toHaveBeenCalledTimes(1);
		expect(refreshSpy).toHaveBeenCalledTimes(1);
		// The failed candidate is gone: paused reverted to the snapshot value.
		expect(plugin.settings.paused).toBe(false);
		expect(plugin.settings.enabledCategories.improvement).toBe(true);
		expect(plugin.settings.categoryTargets.improvement).toBe(2);
	});

	it('togglePause toggles paused and refreshes the store exactly once', async () => {
		const plugin = await makePlugin();
		const saveData = stubSaveData(plugin, async () => {});
		const refreshSpy = vi.spyOn(plugin.store, 'refresh');

		// togglePause is private; reach it via a private-state cast (the pattern
		// this suite uses for saveData/loadData). saveSettings owns the post-save
		// refresh, so togglePause must not emit a second one.
		expect(plugin.settings.paused).toBe(false);
		await (plugin as unknown as { togglePause: () => Promise<void> }).togglePause();

		expect(plugin.settings.paused).toBe(true);
		expect(saveData).toHaveBeenCalledTimes(1);
		expect(refreshSpy).toHaveBeenCalledTimes(1);
	});

	it('serializes independent snapshots and rolls back to the last completed write', async () => {
		const plugin = await makePlugin();
		let release!: () => void;
		const firstWrite = new Promise<void>((resolve) => { release = resolve; });
		const save = stubSaveData(plugin, async () => {});
		save.mockImplementationOnce(() => firstWrite).mockRejectedValueOnce(new Error('disk full'));
		plugin.settings.categoryTargets.improvement = 3;
		const first = plugin.saveSettings();
		plugin.settings.categoryTargets.improvement = 4;
		const second = plugin.saveSettings();
		await Promise.resolve();
		expect(save).toHaveBeenCalledTimes(1);
		expect(save.mock.calls[0]?.[0]).toMatchObject({ categoryTargets: { improvement: 3 } });
		release();
		await first;
		await expect(second).rejects.toThrow('disk full');
		expect(plugin.settings.categoryTargets.improvement).toBe(3);
	});

	it('keeps newer edits queued behind a failed save', async () => {
		const plugin = await makePlugin();
		stubSaveData(plugin, async () => {}).mockRejectedValueOnce(new Error('write failed'));
		plugin.settings.defaultGuidance = 'first';
		const first = plugin.saveSettings();
		plugin.settings.defaultGuidance = 'second';
		const second = plugin.saveSettings();
		await expect(first).rejects.toThrow('write failed');
		await second;
		expect(plugin.settings.defaultGuidance).toBe('second');
	});
});
