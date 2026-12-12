import type { Insight, RunMode, RunStatus, ThinkingStep } from '../types';
import type { SearchBackend } from '../agent/AgentClient';

const MAX_THINKING_STEPS = 200;

export interface InsightsState {
	status: RunStatus;
	insights: Insight[];
	dismissedIds: Set<string>;
	notePath: string | null;
	lastRunAt: number | null;
	lastLatencyMs: number | null;
	lastMode: RunMode | null;
	searchBackend: SearchBackend | null;
	model: string | null;
	thinking: ThinkingStep[];
	/** Informational note about the current run, e.g. that the draft was cut to the cap. */
	notice: string | null;
}

type Listener = (state: InsightsState) => void;

export class InsightsStore {
	private state: InsightsState = {
		status: { kind: 'idle' },
		insights: [],
		dismissedIds: new Set<string>(),
		notePath: null,
		lastRunAt: null,
		lastLatencyMs: null,
		lastMode: null,
		searchBackend: null,
		model: null,
		thinking: [],
		notice: null,
	};
	private dismissals = new Map<string, Set<string>>();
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

	startRun(notePath: string, model: string, mode: RunMode): void {
		this.update({
			status: { kind: 'generating', mode, startedAt: Date.now() },
			notePath,
			model,
			searchBackend: null,
			thinking: [],
			notice: null,
		});
	}

	setNotice(notice: string | null): void {
		this.update({ notice });
	}

	setSearchBackend(backend: SearchBackend): void {
		this.update({ searchBackend: backend });
	}

	pushThinkingStep(step: ThinkingStep): void {
		const next = this.state.thinking.concat(step);
		if (next.length > MAX_THINKING_STEPS) next.splice(0, next.length - MAX_THINKING_STEPS);
		this.update({ thinking: next });
	}

	replaceInsights(insights: Insight[], notePath: string, model: string, mode: RunMode): void {
		const filtered = insights.filter((i) => !this.state.dismissedIds.has(i.id));
		const merged = this.mergeKeyed(this.state.insights, filtered);
		this.update({
			insights: merged,
			notePath,
			model,
			lastMode: mode,
		});
	}

	private mergeKeyed(prev: Insight[], next: Insight[]): Insight[] {
		const prevMap = new Map(prev.map((i) => [i.id, i]));
		const out: Insight[] = [];
		for (const ins of next) {
			const before = prevMap.get(ins.id);
			if (before) {
				out.push({
					...ins,
					isNew: false,
					isUpdated: ins.isUpdated || this.insightFieldsChanged(before, ins),
				});
			} else {
				out.push({ ...ins, isNew: ins.isNew ?? true });
			}
		}
		return out;
	}

	/**
	 * True when any card-relevant field differs between two versions of the same
	 * insight. Metadata-only fields (createdAt, lastTouchedAt) are deliberately
	 * excluded so refreshed timestamps don't trigger false update highlights.
	 */
	private insightFieldsChanged(before: Insight, ins: Insight): boolean {
		return (
			before.title !== ins.title ||
			before.body !== ins.body ||
			JSON.stringify(before.source) !== JSON.stringify(ins.source) ||
			before.category !== ins.category ||
			before.confidence !== ins.confidence ||
			JSON.stringify(before.fix) !== JSON.stringify(ins.fix) ||
			before.currentAnchorText !== ins.currentAnchorText ||
			before.anchorDriftScore !== ins.anchorDriftScore ||
			before.stale !== ins.stale
		);
	}

	finishRun(mode: RunMode): void {
		const startedAt =
			this.state.status.kind === 'generating' ? this.state.status.startedAt : Date.now();
		// Use the already-merged state.insights, which carry the isNew/isUpdated flags
		// computed by replaceInsights.
		const filtered = this.state.insights.filter((i) => !this.state.dismissedIds.has(i.id));
		this.update({
			status: { kind: 'idle' },
			insights: filtered,
			lastRunAt: Date.now(),
			lastLatencyMs: Date.now() - startedAt,
			lastMode: mode,
		});
	}

	failRun(message: string): void {
		this.update({
			status: { kind: 'error', message },
		});
	}

	abortRun(): void {
		this.update({
			status: { kind: 'aborted' },
		});
	}

	clearForNote(notePath: string | null): void {
		if (this.state.notePath === notePath) return;
		this.update({
			notePath,
			insights: [],
			status: { kind: 'idle' },
			thinking: [],
			notice: null,
			dismissedIds: (notePath && this.dismissals.get(notePath)) || new Set<string>(),
			// Metadata from the previous note must not leak into the new one —
			// otherwise the sidebar footer and mode badge show stale values.
			lastRunAt: null,
			lastLatencyMs: null,
			lastMode: null,
			searchBackend: null,
			model: null,
		});
	}

	dismissInsight(id: string, notePath = this.state.notePath): void {
		const dismissed = new Set(notePath ? this.dismissals.get(notePath) : this.state.dismissedIds);
		dismissed.add(id);
		if (notePath) this.dismissals.set(notePath, dismissed);
		if (this.state.notePath !== notePath) return;
		this.update({
			dismissedIds: dismissed,
			insights: this.state.insights.filter((i) => i.id !== id),
		});
	}

	clearTransientFlags(): void {
		const cleared = this.state.insights.map((i) => ({ ...i, isNew: false, isUpdated: false }));
		this.update({ insights: cleared });
	}

	/** Emit a no-payload update so subscribers (e.g. the sidebar) re-render. */
	refresh(): void {
		this.update({});
	}
}
