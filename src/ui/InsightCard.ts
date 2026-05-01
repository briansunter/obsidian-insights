import { Component, MarkdownRenderer, type App } from 'obsidian';
import type { Insight, InsightCategory } from '../types';
import { jumpToPath } from './jumpTo';

const CATEGORY_LABELS: Record<InsightCategory, string> = {
	improvement: 'Improvement',
	'next-idea': 'Next idea',
	connection: 'Connection',
	'counter-argument': 'Counter',
	reference: 'Reference',
	custom: 'Note',
};

export interface InsightCardOptions {
	insight: Insight;
	app: App;
	notePath: string | null;
	parent: Component;
	dim?: boolean;
}

export function renderInsightCard(container: HTMLElement, opts: InsightCardOptions): void {
	const { insight, app, notePath, parent, dim } = opts;
	const card = container.createDiv({ cls: 'insights-card' });
	card.dataset.category = insight.category;
	if (dim) card.addClass('insights-card--dim');

	const header = card.createDiv({ cls: 'insights-card__header' });
	header.createSpan({
		cls: `insights-chip insights-chip--${insight.category}`,
		text: CATEGORY_LABELS[insight.category],
	});
	header.createEl('span', {
		cls: 'insights-card__confidence',
		text: `${Math.round(insight.confidence * 100)}%`,
	});

	card.createDiv({ cls: 'insights-card__title', text: insight.title });

	const body = card.createDiv({ cls: 'insights-card__body' });
	void MarkdownRenderer.render(app, insight.body, body, notePath ?? '', parent);

	const cite = card.createDiv({ cls: 'insights-card__cite' });
	const citeBtn = cite.createEl('button', {
		cls: 'insights-card__cite-btn',
		text: citationLabel(insight),
	});
	citeBtn.addEventListener('click', (evt) => {
		evt.preventDefault();
		void jumpFromInsight(app, insight, notePath);
	});
}

function citationLabel(insight: Insight): string {
	const range =
		insight.source.from === insight.source.to
			? `L${insight.source.from}`
			: `L${insight.source.from}–${insight.source.to}`;
	if (insight.source.kind === 'current-note') return `↪ this note · ${range}`;
	return `↪ ${insight.source.path} · ${range}`;
}

async function jumpFromInsight(
	app: App,
	insight: Insight,
	currentNotePath: string | null,
): Promise<void> {
	const src = insight.source;
	const path = src.kind === 'current-note' ? currentNotePath : src.path;
	if (!path) {
		console.warn('[insights] jump: no path resolved for insight', insight);
		return;
	}
	await jumpToPath(app, path, src.from, src.to);
}
