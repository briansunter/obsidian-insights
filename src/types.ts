export type InsightCategory =
	| 'improvement'
	| 'next-idea'
	| 'connection'
	| 'counter-argument'
	| 'reference'
	| 'custom';

export type InsightSource =
	| { kind: 'current-note'; from: number; to: number }
	| { kind: 'vault-note'; path: string; from: number; to: number };

export interface InsightFix {
	from: number;
	to: number;
	newText: string;
	description?: string;
}

export interface Insight {
	id: string;
	category: InsightCategory;
	title: string;
	body: string;
	source: InsightSource;
	confidence: number;
	fix?: InsightFix;
	originalAnchorText: string;
	currentAnchorText: string;
	anchorDriftScore: number;
	stale: boolean;
	createdAt: number;
	lastTouchedAt: number;
	isNew?: boolean;
	isUpdated?: boolean;
}

export type RunStatus =
	| { kind: 'idle' }
	| { kind: 'generating'; mode: RunMode; startedAt: number }
	| { kind: 'error'; message: string }
	| { kind: 'aborted' };

export type RunMode = 'full' | 'revise' | 'reanchor-only';

export interface RunRequest {
	notePath: string;
	noteText: string;
	cursorLine: number;
	guidance: string;
	enabledCategories: InsightCategory[];
}

export interface ReviseOps {
	drop: string[];
	update: Array<{
		id: string;
		title?: string;
		body?: string;
		source?: InsightSource;
		confidence?: number;
		fix?: InsightFix | null;
	}>;
	add: Insight[];
}

export type ThinkingStep =
	| { kind: 'mode'; mode: RunMode; reason: string; at: number }
	| { kind: 'prompt'; estimatedTokens: number; hunks: number; existing: number; at: number }
	| { kind: 'tool-call'; tool: string; args: unknown; at: number }
	| { kind: 'tool-result'; tool: string; ok: boolean; summary: string; at: number }
	| { kind: 'text'; text: string; at: number }
	| { kind: 'ops'; drop: number; update: number; add: number; rejected: number; at: number }
	| { kind: 'error'; message: string; at: number }
	| { kind: 'finish'; insightCount: number; durationMs: number; at: number };

export const ALL_CATEGORIES: InsightCategory[] = [
	'improvement',
	'next-idea',
	'connection',
	'counter-argument',
	'reference',
	'custom',
];

export const CATEGORY_LABELS: Record<InsightCategory, string> = {
	improvement: 'Improvement',
	'next-idea': 'Next idea',
	connection: 'Connection',
	'counter-argument': 'Counter',
	reference: 'Reference',
	custom: 'Note',
};

export function labelForMode(mode: RunMode): string {
	switch (mode) {
		case 'full': return 'Full regenerate';
		case 'revise': return 'Incremental';
		case 'reanchor-only': return 'Re-anchor';
	}
}
