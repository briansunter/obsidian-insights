import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import type { ChildProcess } from 'child_process';

// Mock child_process before importing spawnQmd so the discovery shell (and any
// qmd spawn) are both intercepted. Lives in its own file so the module-level
// discovery cache in tests/unit/spawnQmd.test.ts is not disturbed.
vi.mock('child_process', () => ({
	spawn: vi.fn(),
}));

import { qmdQuery } from '../../src/util/spawnQmd';
import { spawn } from 'child_process';

const mockSpawn = vi.mocked(spawn);

type MockChildProcess = ChildProcess & { killMock: ReturnType<typeof vi.fn> };

/**
 * A discovery shell that stays open: it never emits 'close' or 'error' on its
 * own, so the only way discovery can settle is the abort path killing it.
 */
function createOpenProcess(): MockChildProcess {
	const killMock = vi.fn();
	return {
		stdout: new EventEmitter(),
		stderr: new EventEmitter(),
		on: vi.fn(),
		kill: killMock,
		killMock,
	} as unknown as MockChildProcess;
}

/**
 * A process whose 'close' fires (once per registered handler) with the given
 * stdout, letting a downstream call settle cleanly.
 */
function createClosingProcess(stdout: string): MockChildProcess {
	const killMock = vi.fn();
	const proc = {
		stdout: new EventEmitter(),
		stderr: new EventEmitter(),
		on: vi.fn(),
		kill: killMock,
		killMock,
	} as unknown as MockChildProcess;
	// eslint-disable-next-line @typescript-eslint/unbound-method
	const on = vi.mocked(proc.on);
	on.mockImplementation((event: string, handler: (...args: unknown[]) => void) => {
		if (event === 'close') {
			setTimeout(() => {
				(proc.stdout as EventEmitter).emit('data', stdout);
				handler(0);
			}, 0);
		}
		return proc;
	});
	return proc;
}

describe('qmdQuery PATH-discovery cancellation', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(() => {
		vi.clearAllTimers();
	});

	it('aborts the in-flight discovery shell, rejects with AbortError, never spawns qmd, and leaves the cache retriable', async () => {
		// First query: discovery spawns a shell that stays open, then we abort.
		const discoveryProc = createOpenProcess();
		mockSpawn.mockReturnValue(discoveryProc);

		const controller = new AbortController();
		const first = qmdQuery({
			query: 'x',
			limit: 5,
			vaultPath: '/vault',
			signal: controller.signal,
		});

		// Let qmdQuery advance past its pre-abort check into buildSpawnEnv,
		// which spawns the discovery shell and registers the abort listener.
		await new Promise((r) => setTimeout(r, 0));
		controller.abort();

		await expect(first).rejects.toMatchObject({ name: 'AbortError' });

		// Only the discovery shell was spawned; qmd itself was never spawned.
		expect(mockSpawn).toHaveBeenCalledTimes(1);
		expect(mockSpawn).toHaveBeenCalledWith(
			expect.any(String),
			expect.arrayContaining(['-lic']),
			expect.any(Object),
		);
		// The discovery shell was killed exactly once on abort.
		expect(discoveryProc.killMock).toHaveBeenCalledTimes(1);

		// Cancellation did not poison the one-shot cache: a later non-aborted
		// query retries PATH discovery. If the cache had stuck, discovery would
		// be skipped and only the qmd spawn would occur (1 more call). Instead
		// discovery runs again, so we see 2 more spawns (retry + qmd) = 3 total.
		const retryProc = createClosingProcess('[]');
		mockSpawn.mockReturnValue(retryProc);
		const hits = await qmdQuery({ query: 'y', limit: 5, vaultPath: '/vault' });
		expect(hits).toEqual([]);
		expect(mockSpawn).toHaveBeenCalledTimes(3);
	});
});
