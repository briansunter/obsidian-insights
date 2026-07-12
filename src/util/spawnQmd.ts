import { spawn } from 'child_process';
import * as path from 'path';

import { createAbortError, isAbortError } from './abort';

export interface QmdHit {
	path: string;
	score: number;
	snippet: string;
	line_from: number;
	line_to: number;
}

const COMMON_BIN_DIRS = [
	'/opt/homebrew/bin',
	'/opt/homebrew/sbin',
	'/usr/local/bin',
	'/opt/local/bin',
	'/usr/bin',
	'/bin',
	'/usr/sbin',
	'/sbin',
];

function homeBinDirs(): string[] {
	const home = process.env.HOME ?? '';
	if (!home) return [];
	return [
		path.join(home, '.local', 'bin'),
		path.join(home, 'bin'),
		path.join(home, '.cargo', 'bin'),
		path.join(home, 'go', 'bin'),
		path.join(home, '.bun', 'bin'),
		path.join(home, '.deno', 'bin'),
		path.join(home, '.volta', 'bin'),
		path.join(home, '.npm-global', 'bin'),
		path.join(home, '.rye', 'shims'),
	];
}

let discoveredShellPath: string | null = null;
let discoveryAttempted = false;
let discoveryPromise: Promise<string | null> | null = null;
let discoveryController: AbortController | null = null;
let discoveryWaiters = 0;

async function discoverShellPath(signal?: AbortSignal): Promise<string | null> {
	if (signal?.aborted) throw createAbortError(signal);
	if (!discoveryAttempted) startShellPathDiscovery();

	// Share an in-flight discovery promise. Returning the cached value while the
	// first query is still discovering PATH let concurrent callers spawn qmd with
	// an incomplete environment and fail to find binaries available only from the
	// user's login shell.
	const shared = discoveryPromise;
	if (!shared) return discoveredShellPath;
	discoveryWaiters++;
	try {
		return await waitForDiscovery(shared, signal);
	} finally {
		discoveryWaiters--;
		if (discoveryWaiters === 0 && discoveryPromise === shared) {
			// No caller still needs this discovery. Abort the shell and reset the
			// cache immediately so a later query can retry without waiting for a
			// platform-specific kill/close event.
			discoveryAttempted = false;
			discoveredShellPath = null;
			discoveryPromise = null;
			const controller = discoveryController;
			discoveryController = null;
			controller?.abort();
		}
	}
}

function startShellPathDiscovery(): void {
	discoveryAttempted = true;
	const shell = process.env.SHELL || '/bin/zsh';
	const controller = new AbortController();
	discoveryController = controller;
	let shared: Promise<string | null>;
	shared = spawnShellPath(shell, controller.signal)
		.then((value) => {
			if (discoveryPromise === shared) {
				discoveredShellPath = value;
				discoveryPromise = null;
				discoveryController = null;
			}
			return value;
		})
		.catch((err) => {
			if (discoveryPromise === shared) {
				discoveryPromise = null;
				discoveryController = null;
				if (isAbortError(err)) {
					discoveryAttempted = false;
					discoveredShellPath = null;
				}
			}
			throw err;
		});
	discoveryPromise = shared;
}

function spawnShellPath(shell: string, signal: AbortSignal): Promise<string | null> {
	return new Promise<string | null>((resolve, reject) => {
		if (signal.aborted) {
			reject(createAbortError(signal));
			return;
		}
		let proc: ReturnType<typeof spawn>;
		let out = '';
		let settled = false;

		const cleanup = (): void => signal.removeEventListener('abort', onAbort);
		const resolveOnce = (value: string | null): void => {
			if (settled) return;
			settled = true;
			cleanup();
			resolve(value);
		};
		const rejectOnce = (err: Error): void => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(err);
		};
		const onAbort = (): void => {
			if (settled) return;
			try { proc.kill(); } catch { /* noop */ }
			rejectOnce(createAbortError(signal));
		};

		try {
			proc = spawn(shell, ['-lic', 'printf "%s" "$PATH"'], {
				timeout: 3000,
				windowsHide: true,
			});
			signal.addEventListener('abort', onAbort);
			if (signal.aborted) {
				onAbort();
				return;
			}

			proc.stdout?.on('data', (d: { toString(): string }) => {
				out += d.toString();
			});
			proc.on('error', () => {
				resolveOnce(null);
			});
			proc.on('close', () => {
				const trimmed = out.trim();
				resolveOnce(trimmed.length > 0 ? trimmed : null);
			});
		} catch {
			resolveOnce(null);
		}
	});
}

function waitForDiscovery(
	promise: Promise<string | null>,
	signal?: AbortSignal,
): Promise<string | null> {
	if (!signal) return promise;
	if (signal.aborted) return Promise.reject(createAbortError(signal));
	return new Promise<string | null>((resolve, reject) => {
		let settled = false;
		const cleanup = (): void => signal.removeEventListener('abort', onAbort);
		const finish = (fn: () => void): void => {
			if (settled) return;
			settled = true;
			cleanup();
			fn();
		};
		const onAbort = (): void => finish(() => reject(createAbortError(signal)));
		signal.addEventListener('abort', onAbort);
		promise.then(
			(value) => finish(() => resolve(value)),
			(err) => finish(() => reject(err instanceof Error ? err : new Error(String(err)))),
		);
		if (signal.aborted) onAbort();
	});
}

async function buildSpawnEnv(signal?: AbortSignal): Promise<Record<string, string | undefined>> {
	const env: Record<string, string | undefined> = { ...process.env };
	const fromShell = await discoverShellPath(signal);
	const existingPath = env.PATH ?? '';
	const parts = new Set<string>();
	if (fromShell) for (const p of fromShell.split(':').filter(Boolean)) parts.add(p);
	for (const p of existingPath.split(':').filter(Boolean)) parts.add(p);
	for (const p of [...COMMON_BIN_DIRS, ...homeBinDirs()]) parts.add(p);
	env.PATH = [...parts].join(':');
	return env;
}

export class QmdNotInstalledError extends Error {
	constructor() {
		super('qmd binary not found on PATH');
		this.name = 'QmdNotInstalledError';
	}
}

export class QmdRunError extends Error {
	constructor(message: string, public readonly exitCode: number | null) {
		super(message);
		this.name = 'QmdRunError';
	}
}

// AbortError helpers live in the neutral ./abort module (also used by the
// lexical scorer). Re-exported here so existing import sites are unchanged.
export { createAbortError, isAbortError };

export interface QmdQueryArgs {
	query: string;
	limit: number;
	vaultPath: string;
	binary?: string;
	timeoutMs?: number;
	signal?: AbortSignal;
}

export async function qmdQuery(args: QmdQueryArgs): Promise<QmdHit[]> {
	const binary = args.binary && args.binary.trim().length > 0 ? args.binary : 'qmd';
	const timeoutMs = args.timeoutMs ?? 5000;
	const signal = args.signal;

	// Pre-abort: reject promptly and never spawn qmd (nor the PATH-discovery shell).
	if (signal?.aborted) throw createAbortError(signal);

	const env = await buildSpawnEnv(signal);

	// The await above may take time (first-run PATH discovery); re-check so we
	// still never spawn qmd when the signal fired while we waited.
	if (signal?.aborted) throw createAbortError(signal);

	return new Promise<QmdHit[]>((resolve, reject) => {
		const proc = spawn(binary, ['query', '--json', '--limit', String(args.limit), args.query], {
			cwd: args.vaultPath,
			windowsHide: true,
			env,
		});

		let stdout = '';
		let stderr = '';
		let settled = false;
		let timer: ReturnType<typeof setTimeout>;

		// Tear down every live resource once we settle: clear the timeout and
		// detach the abort listener so it can never fire on a settled promise.
		function settle(): void {
			clearTimeout(timer);
			if (signal) signal.removeEventListener('abort', onAbort);
		}

		// Abort mid-process: kill the child, clear the timeout, drop the
		// listener, and reject with a standard AbortError.
		function onAbort(): void {
			if (settled) return;
			settled = true;
			settle();
			try { proc.kill(); } catch { /* noop */ }
			reject(createAbortError(signal!));
		}

		timer = setTimeout(() => {
			if (settled) return;
			settled = true;
			settle();
			try { proc.kill(); } catch { /* noop */ }
			reject(new QmdRunError(`qmd timed out after ${timeoutMs}ms`, null));
		}, timeoutMs);

		if (signal) signal.addEventListener('abort', onAbort);

		proc.stdout.on('data', (d: { toString(): string }) => { stdout += d.toString(); });
		proc.stderr.on('data', (d: { toString(): string }) => { stderr += d.toString(); });

		proc.on('error', (err: Error & { code?: string }) => {
			if (settled) return;
			settled = true;
			settle();
			if (err.code === 'ENOENT') reject(new QmdNotInstalledError());
			else reject(err);
		});

		proc.on('close', (code) => {
			if (settled) return;
			settled = true;
			settle();
			if (code !== 0) {
				reject(new QmdRunError(stderr.trim() || `qmd exited ${code}`, code));
				return;
			}
			try {
				const parsed: unknown = JSON.parse(stdout);
				resolve(normalizeQmdHits(parsed));
			} catch (e) {
				reject(new QmdRunError(`qmd produced invalid JSON: ${(e as Error).message}`, code));
			}
		});
	});
}

function unwrapEnvelope(raw: unknown): unknown[] {
	if (Array.isArray(raw)) return raw;
	if (raw && typeof raw === 'object') {
		const o = raw as Record<string, unknown>;
		for (const key of ['results', 'hits', 'matches', 'data', 'items']) {
			const v = o[key];
			if (Array.isArray(v)) return v;
		}
	}
	return [];
}

function pickString(o: Record<string, unknown>, keys: string[]): string | null {
	for (const k of keys) {
		const v = o[k];
		if (typeof v === 'string' && v.length > 0) return v;
	}
	return null;
}

function pickNumber(o: Record<string, unknown>, keys: string[]): number {
	for (const k of keys) {
		const v = o[k];
		if (typeof v === 'number' && Number.isFinite(v)) return v;
	}
	return 0;
}

function normalizeQmdHits(raw: unknown): QmdHit[] {
	const list = unwrapEnvelope(raw);
	const out: QmdHit[] = [];
	for (const item of list) {
		if (!item || typeof item !== 'object') continue;
		const o = item as Record<string, unknown>;
		const path = pickString(o, ['path', 'file', 'filename', 'rel_path', 'relPath']);
		if (!path) continue;
		const lineFrom = Math.max(
			1,
			Math.floor(pickNumber(o, ['line_from', 'from', 'start_line', 'startLine', 'line_start']) || 1),
		);
		const lineTo = Math.max(
			lineFrom,
			Math.floor(pickNumber(o, ['line_to', 'to', 'end_line', 'endLine', 'line_end']) || lineFrom),
		);
		out.push({
			path,
			score: pickNumber(o, ['score', 'rank', 'relevance', 'similarity']),
			snippet: pickString(o, ['snippet', 'text', 'content', 'excerpt', 'preview']) ?? '',
			line_from: lineFrom,
			line_to: lineTo,
		});
	}
	return out;
}
