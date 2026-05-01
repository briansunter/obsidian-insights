import type { Insight, RunStatus } from '../types';
import type { SearchBackend } from '../agent/AgentClient';

export interface InsightsState {
	status: RunStatus;
	insights: Insight[];
	previousInsights: Insight[];
	notePath: string | null;
	lastRunAt: number | null;
	lastLatencyMs: number | null;
	searchBackend: SearchBackend | null;
	model: string | null;
}

type Listener = (state: InsightsState) => void;

export class InsightsStore {
	private state: InsightsState = {
		status: { kind: 'idle' },
		insights: [],
		previousInsights: [],
		notePath: null,
		lastRunAt: null,
		lastLatencyMs: null,
		searchBackend: null,
		model: null,
	};
	private listeners = new Set<Listener>();

	getState(): InsightsState {
		return this.state;
	}

	subscribe(fn: Listener): () => void {
		this.listeners.add(fn);
		fn(this.state);
		return () => this.listeners.delete(fn);
	}

	private update(patch: Partial<InsightsState>): void {
		this.state = { ...this.state, ...patch };
		this.listeners.forEach((l) => l(this.state));
	}

	startRun(notePath: string, model: string): void {
		this.update({
			status: { kind: 'generating', startedAt: Date.now() },
			notePath,
			model,
			previousInsights: this.state.insights,
		});
	}

	setSearchBackend(backend: SearchBackend): void {
		this.update({ searchBackend: backend });
	}

	setPartialInsights(insights: Insight[]): void {
		this.update({ insights });
	}

	finishRun(insights: Insight[]): void {
		const startedAt =
			this.state.status.kind === 'generating' ? this.state.status.startedAt : Date.now();
		this.update({
			status: { kind: 'idle' },
			insights,
			previousInsights: [],
			lastRunAt: Date.now(),
			lastLatencyMs: Date.now() - startedAt,
		});
	}

	failRun(message: string): void {
		this.update({
			status: { kind: 'error', message },
			previousInsights: [],
		});
	}

	abortRun(): void {
		this.update({
			status: { kind: 'aborted' },
			insights: this.state.previousInsights,
			previousInsights: [],
		});
	}

	clearForNote(notePath: string): void {
		if (this.state.notePath === notePath) return;
		this.update({
			notePath,
			insights: [],
			previousInsights: [],
			status: { kind: 'idle' },
		});
	}
}
