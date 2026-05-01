import { streamText, tool } from 'ai';
import type { App } from 'obsidian';
import { z } from 'zod';

import type { InsightsSettings } from '../settings';
import type { Insight, ReviseOps, RunRequest, ThinkingStep } from '../types';
import { InsightSchema } from './schema';
import { pickModel } from './provider';
import {
	SYSTEM_PROMPT_FULL,
	SYSTEM_PROMPT_REVISE,
	buildRevisePrompt,
	buildUserPrompt,
} from './prompts';
import { estimateTokens } from '../util/textDiff';
import {
	searchVaultQmd,
	searchVaultLexical,
	readNote,
	listBacklinks,
	listOutgoingLinks,
	getNoteMetadata,
	findNotesByTag,
	listRecentNotes,
} from './tools';
import type { DiffHunk } from '../util/textDiff';

export type SearchBackend = 'qmd' | 'lexical';

export interface RunCallbacks {
	onSearchBackendChange?: (backend: SearchBackend) => void;
	onPartialInsights: (insights: Insight[]) => void;
	onThinkingStep?: (step: ThinkingStep) => void;
	onSubmitFull?: (insights: Insight[]) => void;
	onReviseOps?: (ops: ReviseOps) => void;
	onError: (err: Error) => void;
	onDone: () => void;
}

export interface FullRunOptions {
	mode: 'full';
	app: App;
	settings: InsightsSettings;
	request: RunRequest;
	signal: AbortSignal;
	callbacks: RunCallbacks;
}

export interface ReviseRunOptions {
	mode: 'revise';
	app: App;
	settings: InsightsSettings;
	request: RunRequest;
	existing: Insight[];
	hunks: DiffHunk[];
	staleIds: Set<string>;
	driftedIds: Set<string>;
	signal: AbortSignal;
	callbacks: RunCallbacks;
}

export type RunOptions = FullRunOptions | ReviseRunOptions;

export class AgentClient {
	private qmdAvailable = true;
	private qmdFailures = 0;

	async run(opts: RunOptions): Promise<void> {
		const { app, settings, request, signal, callbacks, mode } = opts;
		const start = Date.now();
		const toolPaths = new Set<string>();
		let submittedSomething = false;

		try {
			const model = pickModel(settings);

			const useQmd = settings.qmdEnabled && this.qmdAvailable;
			callbacks.onSearchBackendChange?.(useQmd ? 'qmd' : 'lexical');

			const searchTool = useQmd
				? searchVaultQmd({
						app,
						binary: settings.qmdPath,
						timeoutMs: 5000,
						maxFiles: settings.maxSearchFiles,
						maxFileSizeKb: settings.maxFileSizeKb,
						getFailures: () => this.qmdFailures,
						bumpFailure: () => {
							this.qmdFailures++;
						},
						resetFailures: () => {
							this.qmdFailures = 0;
						},
						onUnavailable: () => {
							this.qmdAvailable = false;
							callbacks.onSearchBackendChange?.('lexical');
						},
					})
				: searchVaultLexical({
						app,
						maxFiles: settings.maxSearchFiles,
						maxFileSizeKb: settings.maxFileSizeKb,
					});

			type AnyTool = { execute?: (args: unknown, ctx: unknown) => Promise<unknown> };
			const wrapTool = <T>(name: string, inner: T): T => {
				const t = inner as unknown as AnyTool;
				const original = t.execute;
				if (!original) return inner;
				const wrapped: AnyTool = {
					...t,
					execute: async (args: unknown, ctx: unknown) => {
						callbacks.onThinkingStep?.({
							kind: 'tool-call',
							tool: name,
							args,
							at: Date.now(),
						});
						const result = await original(args, ctx);
						const ok = !!(result && typeof result === 'object' && 'ok' in (result as Record<string, unknown>) && (result as { ok: unknown }).ok);
						trackToolPaths(name, args, result, toolPaths);
						callbacks.onThinkingStep?.({
							kind: 'tool-result',
							tool: name,
							ok,
							summary: summarizeResult(result),
							at: Date.now(),
						});
						return result;
					},
				};
				return wrapped as unknown as T;
			};

			const tools: Record<string, unknown> = {
				search_vault: wrapTool('search_vault', searchTool),
				read_note: wrapTool('read_note', readNote(app)),
				list_backlinks: wrapTool('list_backlinks', listBacklinks(app)),
				list_outgoing_links: wrapTool('list_outgoing_links', listOutgoingLinks(app)),
				get_note_metadata: wrapTool('get_note_metadata', getNoteMetadata(app)),
				find_notes_by_tag: wrapTool('find_notes_by_tag', findNotesByTag(app)),
				list_recent_notes: wrapTool('list_recent_notes', listRecentNotes(app)),
			};

			const maxInsights = Math.max(1, Math.min(settings.maxInsights, 12));

			let systemPrompt: string;
			let userPrompt: string;
			let promptDebug: { hunks: number; existing: number };

			if (mode === 'full') {
				systemPrompt = SYSTEM_PROMPT_FULL;
				userPrompt = buildUserPrompt(request, { maxInsights });
				promptDebug = { hunks: 0, existing: 0 };

				const submitTool = tool({
					description:
						'Submit the final list of insights for the active note. Call this exactly once after any vault research.',
					parameters: z.object({
						insights: z.array(z.unknown()).optional().default([]),
					}),
					execute: async ({ insights }) => {
						submittedSomething = true;
						const cleaned = cleanInsights(insights ?? []);
						callbacks.onSubmitFull?.(cleaned);
						return {
							ok: true,
							accepted: cleaned.length,
							rejected: (insights?.length ?? 0) - cleaned.length,
						};
					},
				});
				tools.submit_insights = wrapTool('submit_insights', submitTool);
			} else {
				systemPrompt = SYSTEM_PROMPT_REVISE;
				const built = buildRevisePrompt({
					req: request,
					existing: opts.existing,
					hunks: opts.hunks,
					staleIds: opts.staleIds,
					driftedIds: opts.driftedIds,
					maxInsights,
					maxDiffChars: Math.max(800, settings.maxDiffTokens * 4),
				});
				userPrompt = built.text;
				promptDebug = { hunks: opts.hunks.length, existing: opts.existing.length };

				const reviseTool = tool({
					description:
						'Submit revisions to the active insights as drop/update/add ops. Call this exactly once after any vault research. drop = remove insights by id; update = edit existing insights by id; add = append brand-new insights.',
					parameters: z.object({
						drop: z.array(z.unknown()).optional().default([]),
						update: z.array(z.unknown()).optional().default([]),
						add: z.array(z.unknown()).optional().default([]),
					}),
					execute: async (params) => {
						submittedSomething = true;
						const drop = (params.drop ?? [])
							.filter((d): d is string => typeof d === 'string');
						const update = cleanUpdates(params.update ?? []);
						const add = cleanInsights(params.add ?? []);
						callbacks.onReviseOps?.({ drop, update, add });
						return {
							ok: true,
							dropped: drop.length,
							updated: update.length,
							added: add.length,
						};
					},
				});
				tools.revise_insights = wrapTool('revise_insights', reviseTool);
			}

			callbacks.onThinkingStep?.({
				kind: 'prompt',
				estimatedTokens: estimateTokens(userPrompt) + estimateTokens(systemPrompt),
				hunks: promptDebug.hunks,
				existing: promptDebug.existing,
				at: Date.now(),
			});

			console.debug('[insights] starting run', {
				mode,
				provider: settings.provider,
				model: settings.model,
				baseURL: settings.baseUrl || '(default)',
				note: request.notePath,
				promptChars: userPrompt.length,
				estTokens: estimateTokens(userPrompt) + estimateTokens(systemPrompt),
			});

			const result = streamText({
				model,
				system: systemPrompt,
				prompt: userPrompt,
				tools: tools as never,
				maxSteps: 6,
				abortSignal: signal,
				maxTokens: settings.maxTokens,
				temperature: 0.4,
				onError: ({ error }) => {
					console.error('[insights] streamText onError:', error);
				},
			});

			let textBuffer = '';
			for await (const part of result.fullStream) {
				if (signal.aborted) return;
				switch (part.type) {
					case 'text-delta':
						textBuffer += part.textDelta;
						break;
					case 'error': {
						const err = part.error instanceof Error ? part.error : new Error(String(part.error));
						console.error('[insights] stream error:', err);
						callbacks.onThinkingStep?.({ kind: 'error', message: err.message, at: Date.now() });
						callbacks.onError(err);
						return;
					}
					case 'finish':
						console.debug('[insights] finish', { reason: part.finishReason, usage: part.usage });
						break;
				}
			}

			if (signal.aborted) return;

			if (textBuffer.trim().length > 0) {
				callbacks.onThinkingStep?.({
					kind: 'text',
					text: textBuffer.slice(0, 800),
					at: Date.now(),
				});
			}

			if (!submittedSomething) {
				const expected = mode === 'full' ? 'submit_insights' : 'revise_insights';
				const msg =
					textBuffer.trim().length > 0
						? `Model produced text instead of calling ${expected}. First 200 chars: ${textBuffer.slice(0, 200)}`
						: `Model finished without calling ${expected}. Check model id, API key, and dev console for upstream errors.`;
				callbacks.onThinkingStep?.({ kind: 'error', message: msg, at: Date.now() });
				callbacks.onError(new Error(msg));
				return;
			}

			callbacks.onThinkingStep?.({
				kind: 'finish',
				insightCount: 0,
				durationMs: Date.now() - start,
				at: Date.now(),
			});
			callbacks.onDone();
		} catch (err) {
			if (signal.aborted) return;
			console.error('[insights] run threw:', err);
			const error = err instanceof Error ? err : new Error(String(err));
			callbacks.onThinkingStep?.({ kind: 'error', message: error.message, at: Date.now() });
			callbacks.onError(error);
		}
	}

	resetSearchBackend(): void {
		this.qmdAvailable = true;
		this.qmdFailures = 0;
	}
}

function trackToolPaths(name: string, args: unknown, result: unknown, set: Set<string>): void {
	if (!result || typeof result !== 'object') return;
	const r = result as Record<string, unknown>;
	if ('hits' in r && Array.isArray(r.hits)) {
		for (const h of r.hits) {
			if (h && typeof h === 'object' && typeof (h as { path: unknown }).path === 'string') {
				set.add((h as { path: string }).path);
			}
		}
	}
	if ('path' in r && typeof r.path === 'string') set.add(r.path);
	if ('notes' in r && Array.isArray(r.notes)) {
		for (const n of r.notes) {
			if (n && typeof n === 'object' && typeof (n as { path: unknown }).path === 'string') {
				set.add((n as { path: string }).path);
			}
		}
	}
	if ('backlinks' in r && Array.isArray(r.backlinks)) {
		for (const b of r.backlinks) {
			if (b && typeof b === 'object' && typeof (b as { path: unknown }).path === 'string') {
				set.add((b as { path: string }).path);
			}
		}
	}
	if ('links' in r && Array.isArray(r.links)) {
		for (const l of r.links) {
			if (l && typeof l === 'object' && typeof (l as { target: unknown }).target === 'string') {
				set.add((l as { target: string }).target);
			}
		}
	}
	if (name === 'read_note' && args && typeof args === 'object' && typeof (args as { path?: unknown }).path === 'string') {
		set.add((args as { path: string }).path);
	}
}

function cleanInsights(raw: unknown[]): Insight[] {
	const out: Insight[] = [];
	for (const item of raw) {
		let parsed = InsightSchema.safeParse(item);
		if (parsed.success) {
			out.push(parsed.data as unknown as Insight);
			continue;
		}
		if (!(item && typeof item === 'object')) {
			console.warn('[insights] dropped non-object insight');
			continue;
		}
		const obj: Record<string, unknown> = { ...(item as Record<string, unknown>) };

		delete obj.fix;
		parsed = InsightSchema.safeParse(obj);
		if (parsed.success) {
			out.push(parsed.data as unknown as Insight);
			continue;
		}

		const coercedSource = coerceSource(obj.source);
		if (coercedSource) {
			obj.source = coercedSource;
			parsed = InsightSchema.safeParse(obj);
			if (parsed.success) {
				out.push(parsed.data as unknown as Insight);
				continue;
			}
		}

		console.warn('[insights] dropped malformed insight:', parsed.error.issues, item);
	}
	return out;
}

function coerceSource(src: unknown): unknown {
	if (!src || typeof src !== 'object') return null;
	const o = src as Record<string, unknown>;
	const fromRaw = o.from ?? o.start ?? o.line ?? o.lineFrom;
	const toRaw = o.to ?? o.end ?? o.lineTo ?? fromRaw;
	const from = typeof fromRaw === 'number' ? Math.max(1, Math.floor(fromRaw)) : null;
	const to = typeof toRaw === 'number' ? Math.max(from ?? 1, Math.floor(toRaw)) : from;
	if (from === null || to === null) return null;
	const path = typeof o.path === 'string' ? o.path : null;
	if (path && path.length > 0) {
		return { kind: 'vault-note', path, from, to };
	}
	return { kind: 'current-note', from, to };
}

function cleanUpdates(raw: unknown[]): ReviseOps['update'] {
	const UpdateSchema = z.object({
		id: z.string(),
		title: z.string().min(1).max(120).optional(),
		body: z.string().min(1).max(1200).optional(),
		source: InsightSchema.shape.source.optional(),
		confidence: z.number().min(0).max(1).optional(),
	});
	const out: ReviseOps['update'] = [];
	for (const item of raw) {
		const result = UpdateSchema.safeParse(item);
		if (result.success) {
			out.push(result.data as ReviseOps['update'][number]);
		} else {
			console.warn('[insights] dropped malformed update op:', result.error.issues);
		}
	}
	return out;
}

function summarizeResult(result: unknown): string {
	if (!result || typeof result !== 'object') return String(result);
	const r = result as Record<string, unknown>;
	if (typeof r.error === 'string') return `error: ${r.error.slice(0, 120)}`;
	if (Array.isArray(r.hits)) return `${r.hits.length} hits`;
	if (Array.isArray(r.notes)) return `${r.notes.length} notes`;
	if (Array.isArray(r.backlinks)) return `${r.backlinks.length} backlinks`;
	if (Array.isArray(r.links)) return `${r.links.length} links`;
	if (Array.isArray(r.headings)) return `${r.headings.length} headings`;
	if (typeof r.accepted === 'number') return `submitted ${r.accepted}`;
	const dropped = typeof r.dropped === 'number' ? r.dropped : 0;
	const updated = typeof r.updated === 'number' ? r.updated : 0;
	const added = typeof r.added === 'number' ? r.added : 0;
	if (dropped !== 0 || updated !== 0 || added !== 0) {
		return `ops: drop=${dropped}, update=${updated}, add=${added}`;
	}
	return 'ok';
}

