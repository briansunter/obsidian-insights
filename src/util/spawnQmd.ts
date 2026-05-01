import { spawn } from 'child_process';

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

export interface QmdQueryArgs {
	query: string;
	limit: number;
	vaultPath: string;
	binary?: string;
	timeoutMs?: number;
}

export function qmdQuery(args: QmdQueryArgs): Promise<QmdHit[]> {
	const binary = args.binary && args.binary.trim().length > 0 ? args.binary : 'qmd';
	const timeoutMs = args.timeoutMs ?? 5000;

	return new Promise<QmdHit[]>((resolve, reject) => {
		const proc = spawn(binary, ['query', '--json', '--limit', String(args.limit), args.query], {
			cwd: args.vaultPath,
			windowsHide: true,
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

function normalizeQmdHits(raw: unknown): QmdHit[] {
	if (!Array.isArray(raw)) return [];
	const out: QmdHit[] = [];
	for (const item of raw) {
		if (!item || typeof item !== 'object') continue;
		const o = item as Record<string, unknown>;
		const path = typeof o.path === 'string' ? o.path : typeof o.file === 'string' ? o.file : null;
		if (!path) continue;
		out.push({
			path,
			score: typeof o.score === 'number' ? o.score : 0,
			snippet: typeof o.snippet === 'string' ? o.snippet : typeof o.text === 'string' ? o.text : '',
			line_from: typeof o.line_from === 'number' ? o.line_from : typeof o.from === 'number' ? o.from : 0,
			line_to: typeof o.line_to === 'number' ? o.line_to : typeof o.to === 'number' ? o.to : 0,
		});
	}
	return out;
}
