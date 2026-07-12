import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'events';
import type { ChildProcess } from 'child_process';

vi.mock('child_process', () => ({
	spawn: vi.fn(),
}));

import { qmdQuery } from '../../src/util/spawnQmd';
import { spawn } from 'child_process';

const mockSpawn = vi.mocked(spawn);

function createClosingProcess(output: string, delayMs: number): ChildProcess {
	const proc = {
		stdout: new EventEmitter(),
		stderr: new EventEmitter(),
		on: vi.fn(),
		kill: vi.fn(),
	} as unknown as ChildProcess;
	// eslint-disable-next-line @typescript-eslint/unbound-method
	const on = vi.mocked(proc.on);
	on.mockImplementation((event: string, handler: (...args: unknown[]) => void) => {
		if (event === 'close') {
			setTimeout(() => {
				(proc.stdout as unknown as EventEmitter).emit('data', output);
				handler(0);
			}, delayMs);
		}
		return proc;
	});
	return proc;
}

describe('qmdQuery concurrent PATH discovery', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('shares one in-flight shell discovery with concurrent queries', async () => {
		const commands: string[] = [];
		mockSpawn.mockImplementation(((command: string) => {
			commands.push(command);
			return createClosingProcess(command === 'qmd' ? '[]' : '/custom/bin', command === 'qmd' ? 0 : 10);
		}) as typeof spawn);

		const first = qmdQuery({ query: 'first', limit: 5, vaultPath: '/vault' });
		const second = qmdQuery({ query: 'second', limit: 5, vaultPath: '/vault' });
		await expect(Promise.all([first, second])).resolves.toEqual([[], []]);

		expect(commands.filter((command) => command !== 'qmd')).toHaveLength(1);
		expect(commands.filter((command) => command === 'qmd')).toHaveLength(2);
	});
});
