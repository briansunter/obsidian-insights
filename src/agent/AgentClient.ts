import { type ToolSet, stepCountIs, streamText, tool } from 'ai';
import type { App, TFile } from 'obsidian';
import { z } from 'zod';

import type { InsightsSettings } from '../settings';
import type { Insight, ReviseOps, RunRequest, ThinkingStep } from '../types';
import { cleanInsights, cleanUpdates, extractObservedPaths } from './resultValidation';
import { pickModel } from './provider';
import {
	exceedsNoteCap,
	SYSTEM_PROMPT_FULL,
	SYSTEM_PROMPT_REVISE,
	buildRevisePrompt,
	buildUserPrompt,
} from './prompts';
import { estimateTokens } from '../util/textDiff';
import {
	searchVaultLexical,
	readNote,
	listBacklinks,
	listOutgoingLinks,
	getNoteMetadata,
	findNotesByTag,
	listRecentNotes,
} from './tools';
import { contextNotes } from './tools/contextNotes';
import type { DiffHunk } from '../util/textDiff';

// Re-exported for backward compatibility: cleanInsights, cleanUpdates, and
// extractObservedPaths now live in ./resultValidation. Existing callers and
// tests import them from here, so preserve the named exports.
export { cleanInsights, cleanUpdates, extractObservedPaths };

export type SearchBackend = 'lexical';

export interface RunCallbacks {
	onSearchBackendChange?: (backend: SearchBackend) => void;
	onThinkingStep?: (step: ThinkingStep) => void;
	onSubmitFull?: (insights: Insight[]) => void;
	onReviseOps?: (ops: ReviseOps) => void;
	onError: (err: Error) => void;
	onDone: () => void;
}

/**
 * Provider retries per request. The SDK default (2) turns one failing request
 * into three, on top of the runner's own backoff for automatic runs. Automatic
 * runs make exactly one attempt and let the backoff space out the next; manual
 * runs and auto-fixes get one retry because the user is waiting on them.
 */
export const AUTOMATIC_RUN_RETRIES = 0;
export const MANUAL_RUN_RETRIES = 1;

export interface FullRunOptions {
	mode: 'full';
	/** Edit-triggered run: no provider retries (the runner backs off instead). */
	automatic?: boolean;
	app: App;
	settings: InsightsSettings;
	request: RunRequest;
	signal: AbortSignal;
	callbacks: RunCallbacks;
}

export interface ReviseRunOptions {
	mode: 'revise';
	automatic?: boolean;
	/** Text of the previous run the hunks were diffed from. */
	previousText?: string;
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

	async run(opts: RunOptions): Promise<void> {
		const { app, settings, request, signal, callbacks, mode } = opts;
		const start = Date.now();
		let submittedSomething = false;
		let submittedCount = 0;
		// The protocol calls the final submission tool (submit_insights or
		// revise_insights) exactly once. Accept only the first call; a later
		// duplicate must not overwrite the committed result, so it skips the
		// callbacks and returns an unsuccessful, provenance-free response.
		let finalSubmitted = false;
		// the citation-provenance rule: a vault-note citation is valid only when its path was returned
		// by a successful vault-tool result in this same run. Vault tools populate
		// this set via wrapTool (from tool RESULTS — never arguments); the
		// submit/revise tools read it to drop invented paths before any callback.
		const observedVaultPaths = new Set<string>();

		try {
			const model = pickModel(settings);

			callbacks.onSearchBackendChange?.('lexical');
			let candidates: TFile[] | undefined;
			const getFiles = () => candidates ??= contextNotes(app, request.notePath, settings.sendFullFrontmatter);
			// An over-cap draft is sent only in part; tools must not hand the rest
			// of it to the model, so they skip the draft's own text.
			const draftCapped = exceedsNoteCap(request.noteText, {
				maxNoteChars: settings.maxNoteChars,
				fullFrontmatter: settings.sendFullFrontmatter,
			});
			const searchTool = searchVaultLexical({
				getFiles: draftCapped ? () => getFiles().filter((f) => f.path !== request.notePath) : getFiles,
				app,
				maxFiles: settings.maxSearchFiles,
				maxFileSizeKb: settings.maxFileSizeKb,
				signal,
				fullFrontmatter: settings.sendFullFrontmatter,
			});
			const excerptLimits = {
				maxExcerptChars: settings.maxExcerptChars,
				fullFrontmatter: settings.sendFullFrontmatter,
			};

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
						if (!SUBMIT_TOOL_NAMES.has(name) && args && typeof args === 'object' && 'path' in args
							&& !getFiles().some(file => file.path === args.path)) {
							return { ok: false, error: 'Choose the draft, a directly linked note, or another open note.' };
						}
						if (draftCapped && DRAFT_TEXT_TOOLS.has(name) && args && typeof args === 'object'
							&& 'path' in args && args.path === request.notePath) {
							return { ok: false, error: 'The draft is over the per-run limit; use only the lines shown in the prompt.' };
						}
						const result = await original(args, ctx);
						const ok = !!(result && typeof result === 'object' && 'ok' in (result as Record<string, unknown>) && (result as { ok: unknown }).ok);
						// Record grounded paths from successful vault-tool results only.
						// The submit/revise tools are excluded so their summaries never
						// count as provenance (the citation-provenance rule).
						if (ok && !SUBMIT_TOOL_NAMES.has(name)) {
							for (const p of extractObservedPaths(result)) observedVaultPaths.add(p);
						}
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

			const tools: ToolSet = {
				search_vault: wrapTool('search_vault', searchTool),
				read_note: wrapTool('read_note', readNote(app, signal, excerptLimits)),
				list_backlinks: wrapTool('list_backlinks', listBacklinks(app, getFiles, signal, settings.sendFullFrontmatter)),
				list_outgoing_links: wrapTool('list_outgoing_links', listOutgoingLinks(app, signal)),
				get_note_metadata: wrapTool('get_note_metadata', getNoteMetadata(app, getFiles, signal, settings.sendFullFrontmatter)),
				find_notes_by_tag: wrapTool('find_notes_by_tag', findNotesByTag(app, getFiles, signal)),
				list_recent_notes: wrapTool('list_recent_notes', listRecentNotes(app, getFiles, signal)),
			};

			const maxInsights = Math.max(1, Math.min(settings.maxInsights, 12));

			let systemPrompt: string;
			let userPrompt: string;
			let promptDebug: { hunks: number; existing: number };

			if (mode === 'full') {
				systemPrompt = SYSTEM_PROMPT_FULL;
				userPrompt = buildUserPrompt(request, {
					maxInsights,
					categoryTargets: settings.categoryTargets,
					maxNoteChars: settings.maxNoteChars,
					fullFrontmatter: settings.sendFullFrontmatter,
				});
				promptDebug = { hunks: 0, existing: 0 };

				const submitTool = tool({
					description:
						'Submit the final list of insights for the active note. Call this exactly once after any vault research.',
					inputSchema: z.object({
						insights: z.array(z.unknown()).optional().default([]),
					}),
					execute: async ({ insights }) => {
						if (finalSubmitted) {
							return {
								ok: false,
								error:
									'submit_insights was already called; the first submission is final and later calls are ignored.',
							};
						}
						finalSubmitted = true;
						submittedSomething = true;
						const cleaned = cleanInsights(insights ?? [], observedVaultPaths);
						submittedCount = cleaned.length;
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
					fullFrontmatter: settings.sendFullFrontmatter,
					previousText: opts.previousText,
				});
				userPrompt = built.text;
				promptDebug = { hunks: opts.hunks.length, existing: opts.existing.length };

				const reviseTool = tool({
					description:
						'Submit revisions to the active insights as drop/update/add ops. Call this exactly once after any vault research. drop = remove insights by id; update = edit existing insights by id; add = append brand-new insights.',
					inputSchema: z.object({
						drop: z.array(z.unknown()).optional().default([]),
						update: z.array(z.unknown()).optional().default([]),
						add: z.array(z.unknown()).optional().default([]),
					}),
					execute: async (params) => {
						if (finalSubmitted) {
							return {
								ok: false,
								error:
									'revise_insights was already called; the first submission is final and later calls are ignored.',
							};
						}
						finalSubmitted = true;
						submittedSomething = true;
						const drop = (params.drop ?? [])
							.filter((d): d is string => typeof d === 'string');
						const update = cleanUpdates(params.update ?? [], observedVaultPaths);
						const add = cleanInsights(params.add ?? [], observedVaultPaths);
						submittedCount = drop.length + update.length + add.length;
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
				tools,
				// Stop as soon as the final submission tool runs. Without this the SDK
				// sends the whole prompt plus tool results back for one more, useless
				// model turn after the result is already committed.
				// The flag is set only when the submission tool actually executed, so a
				// call with invalid arguments still gets a turn to correct itself.
				stopWhen: [stepCountIs(6), () => finalSubmitted],
				abortSignal: signal,
				maxRetries: opts.automatic ? AUTOMATIC_RUN_RETRIES : MANUAL_RUN_RETRIES,
				maxOutputTokens: settings.maxTokens,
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
						textBuffer += part.text;
						break;
					case 'error': {
						const err = part.error instanceof Error ? part.error : new Error(String(part.error));
						if (submittedSomething) {
							// The result is already committed; a failure in a later turn
							// must not turn a finished run into an error.
							console.warn('[insights] stream error after submission (ignored):', err);
							break;
						}
						console.error('[insights] stream error:', err);
						callbacks.onThinkingStep?.({ kind: 'error', message: err.message, at: Date.now() });
						callbacks.onError(err);
						return;
					}
					case 'finish':
						console.debug('[insights] finish', { reason: part.finishReason, usage: part.totalUsage });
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
				insightCount: submittedCount,
				durationMs: Date.now() - start,
				at: Date.now(),
			});
			callbacks.onDone();
		} catch (err) {
			if (signal.aborted) return;
			if (submittedSomething) {
				// The result is already committed; a later transport failure must
				// not turn the finished run into an error.
				console.warn('[insights] run threw after submission (ignored):', err);
				callbacks.onDone();
				return;
			}
			console.error('[insights] run threw:', err);
			const error = err instanceof Error ? err : new Error(String(err));
			callbacks.onThinkingStep?.({ kind: 'error', message: error.message, at: Date.now() });
			callbacks.onError(error);
		}
	}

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

/**
 * Tool names whose results must NOT establish citation provenance. The submit and
 * revise tools are the run's final output, not vault research — their result
 * objects (accepted/rejected/dropped/updated/added) carry no grounded paths, and
 * the citation-provenance rule forbids treating them as a source of citations.
 */
const SUBMIT_TOOL_NAMES = new Set(['submit_insights', 'revise_insights']);

/** Tools that return a note's own text or outline. */
const DRAFT_TEXT_TOOLS = new Set(['read_note', 'get_note_metadata']);
