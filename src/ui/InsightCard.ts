import { Component, MarkdownRenderer, TFile, type App } from 'obsidian';
import type { Insight } from '../types';
import type { InsightsSettings } from '../settings';
import { jumpToPath } from './jumpTo';
import { renderFixControls } from './InsightFixControls';
import { preferredMarkdownView } from './markdownView';
export type { InsightCardHandle } from './InsightFixControls';
import type { InsightCardHandle } from './InsightFixControls';

export interface InsightCardOptions {
	insight: Insight;
	app: App;
	notePath: string | null;
	parent: Component;
	viewSignal?: AbortSignal;
	getSettings: () => InsightsSettings;
	onDismiss: (id: string) => void;
	onApplied?: (id: string) => void;
}

export function renderInsightCard(container: HTMLElement, opts: InsightCardOptions): InsightCardHandle {
	const { insight, app, notePath, parent, getSettings, onDismiss, onApplied } = opts;
	const card = container.createDiv({ cls: 'insights-card' });
	card.dataset.category = insight.category;
	card.dataset.id = insight.id;
	if (insight.isNew) card.addClass('is-new');
	if (insight.isUpdated) card.addClass('is-updated');
	if (insight.stale) card.addClass('is-stale');

	const header = card.createDiv({ cls: 'insights-card__header' });
	header.createEl('h4', { cls: 'insights-card__title', text: insight.title });

	const meta = header.createDiv({ cls: 'insights-card__meta' });
	if (insight.anchorDriftScore > 0.2 && !insight.stale) {
		card.createSpan({
			cls: 'insights-card__drift',
			text: `${Math.round(insight.anchorDriftScore * 100)}% changed`,
			attr: { title: 'The cited text has changed since this insight was written' },
		});
	}
	meta.createSpan({
		cls: 'insights-card__confidence',
		text: `${Math.round(insight.confidence * 100)}%`,
		attr: { title: 'Model confidence' },
	});
	const dismissBtn = meta.createEl('button', {
		cls: 'insights-card__dismiss',
		text: '✕',
		attr: { title: 'Dismiss insight', 'aria-label': `Dismiss ${insight.title}` },
	});
	dismissBtn.addEventListener('click', (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
		onDismiss(insight.id);
	});


	const body = card.createDiv({ cls: 'insights-card__body' });
	const markdown = parent.addChild(new Component());
	void MarkdownRenderer.render(app, insight.body, body, notePath ?? '', markdown).catch(() => body.setText(insight.body));

	const actions = card.createDiv({ cls: 'insights-card__actions' });

	const src = insight.source;
	const path = src.kind === 'vault-note' ? src.path : notePath ?? preferredMarkdownView(app)?.file?.path;
	const target = src.kind === 'vault-note' ? app.vault.getAbstractFileByPath(src.path) : null;
	const available = !insight.stale && !!path && (src.kind === 'current-note' || (target instanceof TFile && target.extension.toLowerCase() === 'md'));
	const name = src.kind === 'current-note' ? 'This note' : src.path;
	const range = src.from === src.to ? `L${src.from}` : `L${src.from}–${src.to}`;
	const citeBtn = actions.createEl('button', {
		cls: 'insights-card__cite-btn',
		text: insight.stale ? 'Text changed · Regenerate to refresh' : available ? `${name} · ${range}` : `Source unavailable · ${name}`,
		attr: { title: available ? `Show ${range} in ${path}` : name },
	});
	citeBtn.disabled = !available;
	if (available && path) {
		citeBtn.addEventListener('click', () => { void jumpToPath(app, path, src.from, src.to); });
	}

	const fixes = available && path
		? renderFixControls(card, actions, { insight, app, editPath: path, currentNotePath: notePath, getSettings, onApplied, viewSignal: opts.viewSignal })
		: null;
	return {
		dispose() {
			fixes?.dispose();
			parent.removeChild(markdown);
		},
	};
}
