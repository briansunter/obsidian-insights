import { spawn } from 'child_process';

import { createAbortError, isAbortError } from './abort';

export interface QmdHit {
	path: string;
	score: number;
	snippet: string;
	line_from: number;
	line_to: number;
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

	if (signal?.aborted) throw createAbortError(signal);

	return new Promise<QmdHit[]>((resolve, reject) => {
		const proc = spawn(binary, ['query', '--json', '--limit', String(args.limit), args.query], {
			cwd: args.vaultPath,
			windowsHide: true,
			shell: false,
		});

		let stdout = '';
		let stderr = '';
		let settled = false;
		let timer: number;

		// Tear down every live resource once we settle: clear the timeout and
		// detach the abort listener so it can never fire on a settled promise.
		function settle(): void {
			window.clearTimeout(timer);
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

		timer = window.setTimeout(() => {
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
