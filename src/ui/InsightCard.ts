import { Component, MarkdownRenderer, MarkdownView, type App } from 'obsidian';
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
	onDismiss: (id: string) => void;
}

export function renderInsightCard(container: HTMLElement, opts: InsightCardOptions): void {
	const { insight, app, notePath, parent, onDismiss } = opts;
	const card = container.createDiv({ cls: 'insights-card' });
	card.dataset.category = insight.category;
	card.dataset.id = insight.id;
	if (insight.isNew) card.addClass('is-new');
	if (insight.isUpdated) card.addClass('is-updated');
	if (insight.stale) card.addClass('is-stale');

	const header = card.createDiv({ cls: 'insights-card__header' });
	header.createSpan({
		cls: `insights-chip insights-chip--${insight.category}`,
		text: CATEGORY_LABELS[insight.category],
	});

	const meta = header.createDiv({ cls: 'insights-card__meta' });
	if (insight.anchorDriftScore > 0.2 && !insight.stale) {
		meta.createSpan({
			cls: 'insights-card__drift',
			text: `drift ${Math.round(insight.anchorDriftScore * 100)}%`,
			attr: { title: 'cited text has changed since the insight was written' },
		});
	}
	meta.createSpan({
		cls: 'insights-card__confidence',
		text: `${Math.round(insight.confidence * 100)}%`,
	});
	const dismissBtn = meta.createEl('button', {
		cls: 'insights-card__dismiss',
		text: '✕',
		attr: { title: 'dismiss this insight' },
	});
	dismissBtn.addEventListener('click', (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
		onDismiss(insight.id);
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
	let path: string | null;
	if (src.kind === 'current-note') {
		path = currentNotePath && currentNotePath.length > 0 ? currentNotePath : null;
		if (!path) {
			let mdPath: string | null = null;
			app.workspace.iterateAllLeaves((leaf) => {
				if (mdPath) return;
				if (leaf.view instanceof MarkdownView && leaf.view.file?.path) {
					mdPath = leaf.view.file.path;
				}
			});
			path = mdPath;
		}
	} else {
		path = src.path;
	}
	if (!path) {
		console.warn('[insights] jump: no path resolved for insight', insight);
		return;
	}
	await jumpToPath(app, path, src.from, src.to);
}
