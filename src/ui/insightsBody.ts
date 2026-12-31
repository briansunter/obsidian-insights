import type { App, Component } from 'obsidian';
import { ALL_CATEGORIES, type Insight, type InsightCategory } from '../types';
import type { InsightsState } from '../runner/InsightsStore';
import type { InsightsSettings } from '../settings';
import { renderInsightCard, type InsightCardHandle } from './InsightCard';
import { cardSignature } from './bodySignature';
import { CATEGORY_LABELS } from './labels';

interface BodyActions {
	app: App;
	parent: Component;
	getSettings: () => InsightsSettings;
	onDismiss: (id: string, path: string | null) => void;
	resetFilters: () => void;
}

interface Card {
	element: HTMLElement;
	handle: InsightCardHandle;
	signature: string;
}

export class InsightsBody {
	private groups = new Map<InsightCategory, HTMLElement>();
	private cards = new Map<string, Card>();
	private message: HTMLElement;
	private notice: HTMLElement;
	private readonly lifetime = new AbortController();

	constructor(private root: HTMLElement, private actions: BodyActions) {
		// Above the cards, so a "note was cut" notice is seen before the feedback.
		this.notice = root.createDiv();
		for (const category of ALL_CATEGORIES) {
			const group = root.createDiv({ cls: 'insights-group' });
			group.createEl('h3', { cls: `insights-group__heading insights-group__heading--${category}` });
			this.groups.set(category, group);
		}
		this.message = root.createDiv();
	}

	render(state: InsightsState, filter: Record<InsightCategory, boolean>): void {
		const visible = state.insights.filter((insight) => filter[insight.category]);
		const ids = new Set(visible.map((insight) => insight.id));
		for (const [id, card] of this.cards) {
			if (!ids.has(id)) this.remove(id, card);
		}
		for (const [category, group] of this.groups) {
			const items = visible.filter((insight) => insight.category === category);
			group.hidden = items.length === 0;
			group.firstElementChild!.textContent = `${CATEGORY_LABELS[category]} · ${items.length}`;
			items.forEach((insight, index) => this.updateCard(group, index + 1, insight, state.notePath));
		}
		this.renderMessage(state, visible.length);
	}

	private updateCard(group: HTMLElement, index: number, insight: Insight, path: string | null): void {
		const signature = JSON.stringify([path, cardSignature(insight)]);
		let card = this.cards.get(insight.id);
		if (!card || signature !== card.signature) {
			if (card) this.remove(insight.id, card);
			const handle = renderInsightCard(group, {
				...this.actions, insight, notePath: path, viewSignal: this.lifetime.signal,
				onDismiss: (id) => this.actions.onDismiss(id, path),
				onApplied: (id) => this.actions.onDismiss(id, path),
			});
			card = { handle, signature, element: group.lastElementChild as HTMLElement };
			this.cards.set(insight.id, card);
		}
		card.element.classList.toggle('is-new', !!insight.isNew);
		card.element.classList.toggle('is-updated', !!insight.isUpdated);
		const next = group.children.item(index);
		if (next !== card.element) group.insertBefore(card.element, next);
	}

	private renderMessage(state: InsightsState, count: number): void {
		this.notice.empty();
		if (state.notice) this.notice.createDiv({ cls: 'insights-notice', text: state.notice });
		this.message.empty();
		const settings = this.actions.getSettings();
		if (state.status.kind === 'error') {
			this.message.createDiv({ cls: 'insights-error', text: state.status.message });
		}
		if (count > 0) {
			if (state.status.kind === 'generating' && count < settings.maxInsights) {
				this.message.createDiv({ cls: 'insights-thinking-trail', text: 'Looking for more…' });
			}
			return;
		}
		if (state.status.kind === 'error' && !state.insights.length) return;
		const empty = this.message.createDiv({ cls: 'insights-empty' });
		if (state.insights.length) {
			empty.createEl('strong', { text: 'All insights are hidden by filters' });
			empty.createEl('button', { text: 'Show all categories' }).addEventListener('click', () => {
				this.actions.resetFilters();
				this.root.scrollTop = 0;
				this.root.querySelector<HTMLButtonElement>('.insights-card__cite-btn')?.focus({ preventScroll: true });
			});
		} else if (state.status.kind === 'generating') {
			const skeleton = empty.createDiv({ cls: 'insights-skeleton' });
			for (let i = 0; i < 3; i++) skeleton.createDiv({ cls: 'insights-skeleton__line' });
		} else if (!settings.apiKey.trim()) {
			empty.createEl('strong', { text: 'Connect your provider' });
			empty.createSpan({ text: 'Choose a provider and enter an API key in Settings → Insights.' });
			empty.createSpan({ text: 'A review sends the draft and relevant note excerpts to that provider.' });
		} else if (!state.notePath) {
			empty.createEl('strong', { text: 'Open a Markdown note' });
			empty.createSpan({ text: 'Select a draft to review it here.' });
		} else {
			empty.createEl('strong', { text: state.dismissedIds.size ? 'All insights dismissed' : 'No insights yet' });
			empty.createSpan({ text: settings.autoRun && !settings.paused
				? 'Edit a note and insights will appear here, or select Generate.'
				: 'Select Generate to get insights for the open note.' });
		}
	}

	private remove(id: string, card: Card): void {
		card.handle.dispose();
		card.element.remove();
		this.cards.delete(id);
	}

	dispose(): void {
		this.lifetime.abort();
		for (const [id, card] of this.cards) this.remove(id, card);
	}
}
