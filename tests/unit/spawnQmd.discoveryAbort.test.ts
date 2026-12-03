import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'events';
import type { ChildProcess } from 'child_process';

vi.mock('child_process', () => ({
	spawn: vi.fn(),
}));

import { qmdQuery } from '../../src/util/spawnQmd';
import { spawn } from 'child_process';

const mockSpawn = vi.mocked(spawn);

type MockChildProcess = ChildProcess & { killMock: ReturnType<typeof vi.fn> };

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
	// eslint-disable-next-line @typescript-eslint/unbound-method -- Inspect the mock listener registrations without invoking the native method.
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

describe('Cancelling an explicit QMD executable', () => {
	it('kills the configured process and allows a subsequent query', async () => {
		const proc = createOpenProcess();
		mockSpawn.mockReturnValue(proc);
		const controller = new AbortController();
		const args = { query: 'x', limit: 5, vaultPath: '/vault', binary: '/user tools/qmd' };
		const pending = qmdQuery({ ...args, signal: controller.signal });
		controller.abort();
		await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
		expect(proc.killMock).toHaveBeenCalledTimes(1);
		expect(mockSpawn).toHaveBeenCalledWith(args.binary, ['query', '--json', '--limit', '5', 'x'], { cwd: '/vault', windowsHide: true, shell: false });
		mockSpawn.mockReturnValue(createClosingProcess('[]'));
		await expect(qmdQuery(args)).resolves.toEqual([]);
		expect(mockSpawn).toHaveBeenCalledTimes(2);
	});
});
