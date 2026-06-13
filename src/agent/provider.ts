import { type LanguageModel } from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { nodeFetch } from '../util/nodeFetch';
import type { InsightsSettings } from '../settings';

export function pickModel(s: InsightsSettings): LanguageModel {
	const apiKey = s.apiKey;
	const baseURL = s.baseUrl?.trim() || undefined;
	const fetch = nodeFetch as unknown as typeof globalThis.fetch;
	switch (s.provider) {
		case 'anthropic': {
			if (baseURL) {
				// Only apply the Bearer-auth header swap for proxy hosts (LiteLLM etc.).
				// When the custom baseURL points at the real Anthropic API, keep x-api-key intact.
				let parsedHost: string;
				try {
					parsedHost = new URL(baseURL).hostname;
				} catch {
					parsedHost = '';
				}
				const isRealAnthropic = parsedHost === 'api.anthropic.com';
				if (!isRealAnthropic) {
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
