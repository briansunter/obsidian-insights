import { streamText, tool, type LanguageModel } from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { App } from 'obsidian';

import type { InsightsSettings } from '../settings';
import type { Insight, RunRequest } from '../types';
import { SubmitInsightsParams } from './schema';
import { SYSTEM_PROMPT, buildUserPrompt } from './prompts';
import { nodeFetch } from '../util/nodeFetch';
import {
	searchVaultQmd,
	searchVaultLexical,
	readNote,
	listBacklinks,
} from './tools';

export type SearchBackend = 'qmd' | 'lexical';

export interface RunCallbacks {
	onSearchBackendChange?: (backend: SearchBackend) => void;
	onPartialInsights: (insights: Insight[]) => void;
	onDone: (insights: Insight[]) => void;
	onError: (err: Error) => void;
}

export interface RunOptions {
	app: App;
	settings: InsightsSettings;
	request: RunRequest;
	signal: AbortSignal;
	callbacks: RunCallbacks;
}

export class AgentClient {
	private qmdAvailable = true;

	async run(opts: RunOptions): Promise<void> {
		const { app, settings, request, signal, callbacks } = opts;
		let collected: Insight[] = [];

		try {
			const model = pickModel(settings);

			const useQmd = settings.qmdEnabled && this.qmdAvailable;
			callbacks.onSearchBackendChange?.(useQmd ? 'qmd' : 'lexical');

			const searchTool = useQmd
				? searchVaultQmd({
						app,
						binary: settings.qmdPath,
						timeoutMs: 5000,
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

			const submitInsights = tool({
				description:
					'Submit the final list of insights for the active note. Call this exactly once after any vault research. Calling this ends your turn.',
				parameters: SubmitInsightsParams,
				execute: async ({ insights }) => {
					collected = insights as Insight[];
					callbacks.onPartialInsights(collected);
					return { ok: true, accepted: insights.length };
				},
			});

			const tools = {
				search_vault: searchTool,
				read_note: readNote(app),
				list_backlinks: listBacklinks(app),
				submit_insights: submitInsights,
			};

			const maxInsights = Math.max(1, Math.min(settings.maxInsights, 12));
			const userPrompt = buildUserPrompt(request, { maxInsights });

			console.debug('[insights] starting run', {
				provider: settings.provider,
				model: settings.model,
				baseURL: settings.baseUrl || '(default)',
				note: request.notePath,
				bytes: request.noteText.length,
			});

			const result = streamText({
				model,
				system: SYSTEM_PROMPT,
				prompt: userPrompt,
				tools,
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
					case 'tool-call':
						console.debug('[insights] tool-call', part.toolName, part.args);
						break;
					case 'tool-result':
						console.debug('[insights] tool-result', part.toolName, summarizeForLog(part.result));
						break;
					case 'error': {
						const err = part.error instanceof Error ? part.error : new Error(String(part.error));
						console.error('[insights] stream error:', err);
						callbacks.onError(err);
						return;
					}
					case 'finish':
						console.debug('[insights] finish', { reason: part.finishReason, usage: part.usage });
						break;
				}
			}

			if (signal.aborted) return;

			if (collected.length === 0) {
				console.warn('[insights] run finished with 0 insights. Model text was:', textBuffer.slice(0, 800));
				callbacks.onError(
					new Error(
						textBuffer.trim().length > 0
							? `Model responded with text instead of calling submit_insights. First 200 chars: ${textBuffer.slice(0, 200)}`
							: 'Model finished without producing any insights. Check model id, API key, and dev console for upstream errors.',
					),
				);
				return;
			}

			console.debug('[insights] done with', collected.length, 'insights');
			callbacks.onDone(collected);
		} catch (err) {
			if (signal.aborted) return;
			console.error('[insights] run threw:', err);
			callbacks.onError(err instanceof Error ? err : new Error(String(err)));
		}
	}

	resetSearchBackend(): void {
		this.qmdAvailable = true;
	}
}

function summarizeForLog(result: unknown): string {
	try {
		const s = JSON.stringify(result);
		return s.length > 300 ? s.slice(0, 300) + '…' : s;
	} catch {
		return String(result);
	}
}

function pickModel(s: InsightsSettings): LanguageModel {
	const apiKey = s.apiKey;
	const baseURL = s.baseUrl?.trim() || undefined;
	const fetch = nodeFetch as unknown as typeof globalThis.fetch;
	switch (s.provider) {
		case 'anthropic': {
			if (baseURL) {
				// Third-party Anthropic-compatible proxy (Z.AI, Claude Code-style).
				// These use `Authorization: Bearer ...` (the ANTHROPIC_AUTH_TOKEN path),
				// not the canonical `x-api-key` header.
				const proxyFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
					const h = new Headers(init?.headers);
					h.delete('x-api-key');
					h.set('Authorization', `Bearer ${apiKey}`);
					return nodeFetch(input, { ...init, headers: h });
				}) as unknown as typeof globalThis.fetch;
				const provider = createAnthropic({
					apiKey: apiKey || 'unused',
					baseURL,
					fetch: proxyFetch,
				});
				return provider(s.model);
			}
			const provider = createAnthropic({ apiKey, baseURL, fetch });
			return provider(s.model);
		}
		case 'openai': {
			const provider = createOpenAI({ apiKey, baseURL, fetch });
			return provider(s.model);
		}
		case 'google': {
			const provider = createGoogleGenerativeAI({ apiKey, baseURL, fetch });
			return provider(s.model);
		}
		case 'openrouter': {
			const provider = createOpenAICompatible({
				name: 'openrouter',
				apiKey,
				baseURL: baseURL ?? 'https://openrouter.ai/api/v1',
				fetch,
			});
			return provider(s.model);
		}
		default: {
			const exhaustive: never = s.provider;
			throw new Error(`Unknown provider: ${exhaustive as string}`);
		}
	}
}
