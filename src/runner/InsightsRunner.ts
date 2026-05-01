import { MarkdownView, type App } from 'obsidian';
import type { Insight, RunRequest } from '../types';
import { ALL_CATEGORIES } from '../types';
import type { InsightsSettings } from '../settings';
import { AgentClient } from '../agent/AgentClient';
import { fnv1a } from '../util/hash';
import { InsightsStore } from './InsightsStore';

export interface RunnerDeps {
	app: App;
	store: InsightsStore;
	getSettings: () => InsightsSettings;
}

const CACHE_LIMIT = 32;

export class InsightsRunner {
	private deps: RunnerDeps;
	private agent = new AgentClient();
	private currentController: AbortController | null = null;
	private cache = new Map<string, Insight[]>();

	constructor(deps: RunnerDeps) {
		this.deps = deps;
	}

	async run(opts: { force?: boolean; reason?: string } = {}): Promise<void> {
		const { app, store, getSettings } = this.deps;
		const settings = getSettings();

		const view = app.workspace.getActiveViewOfType(MarkdownView);
		const file = view?.file;
		if (!view || !file) return;

		store.clearForNote(file.path);

		const text = view.editor.getValue();
		if (text.length < settings.minNoteChars) return;

		const enabledCategories = ALL_CATEGORIES.filter(
			(c) => settings.enabledCategories[c] !== false,
		);

		const cursor = view.editor.getCursor();
		const guidance = settings.defaultGuidance ?? '';
		const cacheKey = this.cacheKey(file.path, text, guidance, settings, enabledCategories);

		if (!opts.force) {
			const cached = this.cache.get(cacheKey);
			if (cached) {
				store.finishRun(cached);
				return;
			}
		}

		if (!settings.apiKey || settings.apiKey.trim().length === 0) {
			store.failRun('No API key set. Open plugin settings to configure.');
			return;
		}

		this.currentController?.abort();
		const controller = new AbortController();
		this.currentController = controller;

		store.startRun(file.path, settings.model);

		const request: RunRequest = {
			notePath: file.path,
			noteText: text,
			cursorLine: cursor.line,
			guidance,
			enabledCategories,
		};

		await this.agent.run({
			app,
			settings,
			request,
			signal: controller.signal,
			callbacks: {
				onSearchBackendChange: (backend) => store.setSearchBackend(backend),
				onPartialInsights: (insights) => store.setPartialInsights(insights),
				onDone: (insights) => {
					store.finishRun(insights);
					this.cache.set(cacheKey, insights);
					this.trimCache();
				},
				onError: (err) => store.failRun(err.message),
			},
		});

		if (this.currentController === controller) {
			this.currentController = null;
		}
	}

	abort(): void {
		this.currentController?.abort();
		this.currentController = null;
	}

	resetSearchBackend(): void {
		this.agent.resetSearchBackend();
	}

	private cacheKey(
		notePath: string,
		text: string,
		guidance: string,
		s: InsightsSettings,
		categories: string[],
	): string {
		const composite = [
			notePath,
			fnv1a(text),
			fnv1a(guidance),
			s.model,
			s.provider,
			categories.sort().join(','),
			String(s.maxInsights),
		].join('');
		return fnv1a(composite);
	}

	private trimCache(): void {
		if (this.cache.size <= CACHE_LIMIT) return;
		const overflow = this.cache.size - CACHE_LIMIT;
		const keys = this.cache.keys();
		for (let i = 0; i < overflow; i++) {
			const next = keys.next();
			if (next.done || next.value === undefined) break;
			this.cache.delete(next.value);
		}
	}
}
