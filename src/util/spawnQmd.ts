import { spawn } from 'child_process';
import * as path from 'path';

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

async function discoverShellPath(): Promise<string | null> {
	if (discoveryAttempted) return discoveredShellPath;
	discoveryAttempted = true;
	const shell = process.env.SHELL || '/bin/zsh';
	return new Promise<string | null>((resolve) => {
		try {
			const proc = spawn(shell, ['-lic', 'printf "%s" "$PATH"'], {
				timeout: 3000,
				windowsHide: true,
			});
			let out = '';
			proc.stdout.on('data', (d: { toString(): string }) => {
				out += d.toString();
			});
			proc.on('error', () => {
				resolve(null);
			});
			proc.on('close', () => {
				const trimmed = out.trim();
				discoveredShellPath = trimmed.length > 0 ? trimmed : null;
				resolve(discoveredShellPath);
			});
		} catch {
			resolve(null);
		}
	});
}

async function buildSpawnEnv(): Promise<Record<string, string | undefined>> {
	const env: Record<string, string | undefined> = { ...process.env };
	const fromShell = await discoverShellPath();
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

export interface QmdQueryArgs {
	query: string;
	limit: number;
	vaultPath: string;
	binary?: string;
	timeoutMs?: number;
}

export async function qmdQuery(args: QmdQueryArgs): Promise<QmdHit[]> {
	const binary = args.binary && args.binary.trim().length > 0 ? args.binary : 'qmd';
	const timeoutMs = args.timeoutMs ?? 5000;
	const env = await buildSpawnEnv();

	return new Promise<QmdHit[]>((resolve, reject) => {
		const proc = spawn(binary, ['query', '--json', '--limit', String(args.limit), args.query], {
			cwd: args.vaultPath,
			windowsHide: true,
			env,
		});

		let stdout = '';
		let stderr = '';
		let settled = false;

		const timer = setTimeout(() => {
			if (settled) return;
			settled = true;
			try { proc.kill(); } catch { /* noop */ }
			reject(new QmdRunError(`qmd timed out after ${timeoutMs}ms`, null));
		}, timeoutMs);

		proc.stdout.on('data', (d: { toString(): string }) => { stdout += d.toString(); });
		proc.stderr.on('data', (d: { toString(): string }) => { stderr += d.toString(); });

		proc.on('error', (err: Error & { code?: string }) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			if (err.code === 'ENOENT') reject(new QmdNotInstalledError());
			else reject(err);
		});

		proc.on('close', (code) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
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
