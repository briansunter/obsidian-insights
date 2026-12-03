import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import type { ChildProcess } from 'child_process';

// We mock child_process before importing spawnQmd
vi.mock('child_process', () => ({
	spawn: vi.fn(),
}));

import { qmdQuery, QmdNotInstalledError, QmdRunError } from '../../src/util/spawnQmd';
import { spawn } from 'child_process';

const mockSpawn = vi.mocked(spawn);

type MockChildProcess = ChildProcess & { killMock: ReturnType<typeof vi.fn> };

function createMockProcess(opts: {
	stdout?: string;
	stderr?: string;
	exitCode?: number;
	errorCode?: string;
	delay?: number;
}): MockChildProcess {
	const killMock = vi.fn();
	const proc = {
		stdout: new EventEmitter(),
		stderr: new EventEmitter(),
		on: vi.fn(),
		kill: killMock,
		killMock,
	} as unknown as MockChildProcess;

	// eslint-disable-next-line @typescript-eslint/unbound-method -- Inspect the mock listener registrations without invoking the native method.
	const _on = vi.mocked(proc.on);

	_on.mockImplementation((event: string, handler: (...args: unknown[]) => void) => {
		if (event === 'error' && opts.errorCode) {
			setTimeout(() => {
				const err = new Error('spawn ENOENT') as NodeJS.ErrnoException;
				err.code = opts.errorCode;
				handler(err);
			}, opts.delay ?? 0);
		}
		if (event === 'close') {
			setTimeout(() => {
				if (!opts.errorCode) {
					if (opts.stdout) {
						(proc.stdout as EventEmitter).emit('data', opts.stdout);
					}
					if (opts.stderr) {
						(proc.stderr as EventEmitter).emit('data', opts.stderr);
					}
					handler(opts.exitCode ?? 0);
				}
			}, opts.delay ?? 0);
		}
		return proc;
	});

	return proc;
}

describe('QmdNotInstalledError', () => {
	it('has the right name and message', () => {
		const err = new QmdNotInstalledError();
		expect(err.name).toBe('QmdNotInstalledError');
		expect(err.message).toBe('qmd binary not found on PATH');
		expect(err).toBeInstanceOf(Error);
	});
});

describe('QmdRunError', () => {
	it('has the right name and message', () => {
		const err = new QmdRunError('test error', 1);
		expect(err.name).toBe('QmdRunError');
		expect(err.message).toBe('test error');
		expect(err.exitCode).toBe(1);
		expect(err).toBeInstanceOf(Error);
	});

	it('accepts null exit code', () => {
		const err = new QmdRunError('timeout', null);
		expect(err.exitCode).toBeNull();
	});
});

describe('qmdQuery', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(() => {
		vi.clearAllTimers();
	});

	it('returns parsed hits on success', async () => {
		const mockOutput = JSON.stringify([
			{ path: 'notes/foo.md', score: 0.9, snippet: 'Hello world', line_from: 1, line_to: 3 },
		]);

		const proc = createMockProcess({ stdout: mockOutput });
		mockSpawn.mockReturnValue(proc);

		const hits = await qmdQuery({
			query: 'hello',
			limit: 5,
			vaultPath: '/vault',
		});

		expect(hits).toHaveLength(1);
		expect(hits[0]!.path).toBe('notes/foo.md');
		expect(hits[0]!.score).toBeCloseTo(0.9);
		expect(hits[0]!.snippet).toBe('Hello world');
		expect(hits[0]!.line_from).toBe(1);
		expect(hits[0]!.line_to).toBe(3);
	});

	it('handles envelope-wrapped results array', async () => {
		const mockOutput = JSON.stringify({
			results: [{ path: 'foo.md', score: 0.5, snippet: 'test' }],
		});
		const proc = createMockProcess({ stdout: mockOutput });
		mockSpawn.mockReturnValue(proc);

		const hits = await qmdQuery({ query: 'test', limit: 5, vaultPath: '/vault' });
		expect(hits).toHaveLength(1);
		expect(hits[0]!.path).toBe('foo.md');
	});

	it('normalizes alternate field names', async () => {
		const mockOutput = JSON.stringify([
			{ file: 'bar.md', rank: 0.7, text: 'excerpt here', start_line: 2, end_line: 5 },
		]);
		const proc = createMockProcess({ stdout: mockOutput });
		mockSpawn.mockReturnValue(proc);

		const hits = await qmdQuery({ query: 'test', limit: 5, vaultPath: '/vault' });
		expect(hits[0]!.path).toBe('bar.md');
		expect(hits[0]!.score).toBeCloseTo(0.7);
		expect(hits[0]!.snippet).toBe('excerpt here');
		expect(hits[0]!.line_from).toBe(2);
		expect(hits[0]!.line_to).toBe(5);
	});

	it('skips items without a path', async () => {
		const mockOutput = JSON.stringify([
			{ score: 0.9, snippet: 'no path here' },
			{ path: 'valid.md', score: 0.5 },
		]);
		const proc = createMockProcess({ stdout: mockOutput });
		mockSpawn.mockReturnValue(proc);

		const hits = await qmdQuery({ query: 'test', limit: 5, vaultPath: '/vault' });
		expect(hits).toHaveLength(1);
		expect(hits[0]!.path).toBe('valid.md');
	});

	it('throws QmdNotInstalledError when binary not found (ENOENT)', async () => {
		const proc = createMockProcess({ errorCode: 'ENOENT' });
		mockSpawn.mockReturnValue(proc);

		await expect(
			qmdQuery({ query: 'hello', limit: 5, vaultPath: '/vault' }),
		).rejects.toBeInstanceOf(QmdNotInstalledError);
	});

	it('throws QmdRunError on non-zero exit code', async () => {
		const proc = createMockProcess({ stderr: 'index not built', exitCode: 1 });
		mockSpawn.mockReturnValue(proc);

		await expect(
			qmdQuery({ query: 'hello', limit: 5, vaultPath: '/vault' }),
		).rejects.toBeInstanceOf(QmdRunError);
	});

	it('throws QmdRunError on invalid JSON output', async () => {
		const proc = createMockProcess({ stdout: 'not valid json', exitCode: 0 });
		mockSpawn.mockReturnValue(proc);

		await expect(
			qmdQuery({ query: 'hello', limit: 5, vaultPath: '/vault' }),
		).rejects.toBeInstanceOf(QmdRunError);
	});

	it('uses custom binary when specified', async () => {
		const proc = createMockProcess({ stdout: '[]' });
		mockSpawn.mockReturnValue(proc);

		await qmdQuery({ query: 'test', limit: 5, vaultPath: '/vault', binary: '/usr/local/bin/qmd' });

		expect(mockSpawn).toHaveBeenCalledWith(
			'/usr/local/bin/qmd',
			expect.any(Array),
			expect.any(Object),
		);
	});

	it('uses "qmd" as default binary when binary option is empty', async () => {
		const proc = createMockProcess({ stdout: '[]' });
		mockSpawn.mockReturnValue(proc);

		await qmdQuery({ query: 'test', limit: 5, vaultPath: '/vault', binary: '' });

		expect(mockSpawn).toHaveBeenCalledWith('qmd', expect.any(Array), expect.any(Object));
	});

	it('uses "qmd" as default binary when binary option is whitespace', async () => {
		const proc = createMockProcess({ stdout: '[]' });
		mockSpawn.mockReturnValue(proc);

		await qmdQuery({ query: 'test', limit: 5, vaultPath: '/vault', binary: '   ' });

		expect(mockSpawn).toHaveBeenCalledWith('qmd', expect.any(Array), expect.any(Object));
	});

	it('enforces minimum line_from of 1', async () => {
		const mockOutput = JSON.stringify([{ path: 'f.md', line_from: 0, line_to: 0 }]);
		const proc = createMockProcess({ stdout: mockOutput });
		mockSpawn.mockReturnValue(proc);

		const hits = await qmdQuery({ query: 'test', limit: 5, vaultPath: '/vault' });
		expect(hits[0]!.line_from).toBe(1);
		expect(hits[0]!.line_to).toBe(1);
	});

	it('handles hits envelope key variants', async () => {
		const proc = createMockProcess({ stdout: JSON.stringify({ hits: [{ path: 'a.md' }] }) });
		mockSpawn.mockReturnValue(proc);
		const hits = await qmdQuery({ query: 'test', limit: 5, vaultPath: '/vault' });
		expect(hits[0]!.path).toBe('a.md');
	});

	it('handles matches envelope key', async () => {
		const proc = createMockProcess({ stdout: JSON.stringify({ matches: [{ path: 'b.md' }] }) });
		mockSpawn.mockReturnValue(proc);
		const hits = await qmdQuery({ query: 'test', limit: 5, vaultPath: '/vault' });
		expect(hits[0]!.path).toBe('b.md');
	});

	it('handles data envelope key', async () => {
		const proc = createMockProcess({ stdout: JSON.stringify({ data: [{ path: 'c.md' }] }) });
		mockSpawn.mockReturnValue(proc);
		const hits = await qmdQuery({ query: 'test', limit: 5, vaultPath: '/vault' });
		expect(hits[0]!.path).toBe('c.md');
	});

	it('handles items envelope key', async () => {
		const proc = createMockProcess({ stdout: JSON.stringify({ items: [{ path: 'd.md' }] }) });
		mockSpawn.mockReturnValue(proc);
		const hits = await qmdQuery({ query: 'test', limit: 5, vaultPath: '/vault' });
		expect(hits[0]!.path).toBe('d.md');
	});

	it('returns empty array for non-object, non-array JSON', async () => {
		const proc = createMockProcess({ stdout: JSON.stringify({ unknown: [{ path: 'e.md' }] }) });
		mockSpawn.mockReturnValue(proc);
		const hits = await qmdQuery({ query: 'test', limit: 5, vaultPath: '/vault' });
		expect(hits).toHaveLength(0);
	});

	it('throws the error directly for non-ENOENT spawn errors', async () => {
		const proc = createMockProcess({ errorCode: 'EACCES' });
		mockSpawn.mockReturnValue(proc);

		await expect(
			qmdQuery({ query: 'hello', limit: 5, vaultPath: '/vault' }),
		).rejects.toThrow('spawn ENOENT');
	});

	it('passes --limit argument to qmd binary', async () => {
		const proc = createMockProcess({ stdout: '[]' });
		mockSpawn.mockReturnValue(proc);

		await qmdQuery({ query: 'test', limit: 7, vaultPath: '/vault' });
		expect(mockSpawn).toHaveBeenCalledWith(
			'qmd',
			expect.arrayContaining(['--limit', '7']),
			expect.any(Object),
		);
	});
});

describe('qmdQuery cancellation', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(() => {
		vi.clearAllTimers();
	});

	it('rejects with an AbortError and never spawns when pre-aborted', async () => {
		const proc = createMockProcess({ stdout: '[]' });
		mockSpawn.mockReturnValue(proc);

		const controller = new AbortController();
		controller.abort();

		await expect(
			qmdQuery({ query: 'x', limit: 5, vaultPath: '/vault', signal: controller.signal }),
		).rejects.toMatchObject({ name: 'AbortError' });

		// Pre-abort must short-circuit before spawning qmd (or the discovery shell).
		expect(mockSpawn).not.toHaveBeenCalled();
		expect(proc.killMock).not.toHaveBeenCalled();
	});

	it('rejects with an AbortError, kills the child, and clears its timeout when aborted mid-process', async () => {
		// A process that will not close on its own during the test.
		const proc = createMockProcess({ stdout: '[]', delay: 10000 });
		mockSpawn.mockReturnValue(proc);

		const controller = new AbortController();
		const promise = qmdQuery({
			query: 'x',
			limit: 5,
			vaultPath: '/vault',
			signal: controller.signal,
		});

		// Let qmdQuery advance past its awaits (PATH discovery + the abort
		// re-check) so it has spawned and registered its abort listener, then
		// abort mid-process.
		await new Promise((r) => setTimeout(r, 0));
		controller.abort();

		await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
		// It reached the mid-process path (spawned) and killed the child on abort.
		expect(mockSpawn).toHaveBeenCalled();
		expect(proc.killMock).toHaveBeenCalledTimes(1);
	});

	it('does not abort a successful run when no signal is supplied', async () => {
		const proc = createMockProcess({ stdout: JSON.stringify([{ path: 'a.md' }]) });
		mockSpawn.mockReturnValue(proc);

		const hits = await qmdQuery({ query: 'x', limit: 5, vaultPath: '/vault' });
		expect(hits).toHaveLength(1);
		expect(proc.killMock).not.toHaveBeenCalled();
	});
});
