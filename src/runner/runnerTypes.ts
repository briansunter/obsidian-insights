import type { Insight, RunMode } from '../types';

export interface RunSnapshot {
	text: string;
	insights: Insight[];
	lastRunAt: number;
	lastMode: RunMode;
}

export interface RunCtx {
	startedAt: number;
	notePath: string;
	textAtStart: string;
	signal: AbortSignal;
	mode: RunMode;
	committed: boolean;
	skippedReason: string | null;
}
