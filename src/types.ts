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

export interface Insight {
	category: InsightCategory;
	title: string;
	body: string;
	source: InsightSource;
	confidence: number;
}

export type RunStatus =
	| { kind: 'idle' }
	| { kind: 'generating'; startedAt: number }
	| { kind: 'error'; message: string }
	| { kind: 'aborted' };

export interface RunRequest {
	notePath: string;
	noteText: string;
	cursorLine: number;
	guidance: string;
	enabledCategories: InsightCategory[];
}

export const ALL_CATEGORIES: InsightCategory[] = [
	'improvement',
	'next-idea',
	'connection',
	'counter-argument',
	'reference',
	'custom',
];
