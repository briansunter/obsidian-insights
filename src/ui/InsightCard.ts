import { Component, MarkdownRenderer, MarkdownView, TFile, type App } from 'obsidian';
import type { Insight, InsightCategory, InsightFix } from '../types';
import type { InsightsSettings } from '../settings';
import { jumpToPath } from './jumpTo';
import { applyFix } from './applyFix';
import { requestAutoFix } from '../agent/autoFix';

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
	getSettings: () => InsightsSettings;
	onDismiss: (id: string) => void;
	onApplied?: (id: string) => void;
}

export function renderInsightCard(container: HTMLElement, opts: InsightCardOptions): void {
	const { insight, app, notePath, parent, getSettings, onDismiss, onApplied } = opts;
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

	const actions = card.createDiv({ cls: 'insights-card__actions' });

	const citeBtn = actions.createEl('button', {
		cls: 'insights-card__cite-btn',
		text: citationLabel(app, insight, notePath),
	});
	citeBtn.addEventListener('click', (evt) => {
		evt.preventDefault();
		void jumpFromInsight(app, insight, notePath);
	});

	const editPath = resolveEffectivePath(app, insight, notePath);
	if (editPath) {
		renderFixControls(card, actions, {
			insight,
			app,
			editPath,
			currentNotePath: notePath,
			getSettings,
			onApplied,
		});
	}
}

function resolveEffectivePath(
	app: App,
	insight: Insight,
	currentNotePath: string | null,
): string | null {
	const fallback = currentNotePath && currentNotePath.length > 0 ? currentNotePath : firstMarkdownPath(app);
	const src = insight.source;
	if (src.kind === 'current-note') return fallback;
	if (!src.path || src.path.length === 0) return fallback;
	if (isPlaceholderPath(src.path)) return fallback;
	const file = app.vault.getAbstractFileByPath(src.path);
	if (!(file instanceof TFile)) return fallback;
	return src.path;
}

function isPlaceholderPath(path: string): boolean {
	const stripped = path.trim().replace(/\.md$/, '').toLowerCase();
	return (
		stripped === 'current-note' ||
		stripped === 'current_note' ||
		stripped === 'currentnote' ||
		stripped === 'this-note' ||
		stripped === 'this_note' ||
		stripped === 'thisnote' ||
		stripped === 'active-note' ||
		stripped === 'activenote' ||
		stripped === 'note'
	);
}

function firstMarkdownPath(app: App): string | null {
	let found: string | null = null;
	app.workspace.iterateAllLeaves((leaf) => {
		if (found) return;
		if (leaf.view instanceof MarkdownView && leaf.view.file?.path) {
			found = leaf.view.file.path;
		}
	});
	return found;
}

interface FixButtonOptions {
	insight: Insight;
	app: App;
	editPath: string;
	currentNotePath: string | null;
	getSettings: () => InsightsSettings;
	onApplied?: (id: string) => void;
}

function renderFixControls(
	card: HTMLElement,
	actions: HTMLElement,
	opts: FixButtonOptions,
): void {
	const { insight, app, editPath, currentNotePath, getSettings, onApplied } = opts;
	const hasFix = !!insight.fix;
	const isOtherNote = editPath !== currentNotePath;

	const baseLabel = hasFix
		? insight.fix!.description
			? `Apply: ${insight.fix!.description}`
			: `Apply fix (L${insight.fix!.from}${insight.fix!.to !== insight.fix!.from ? '–L' + insight.fix!.to : ''})`
		: 'Auto-fix';
	const label = isOtherNote ? `${baseLabel} → ${shortPath(editPath)}` : baseLabel;

	const group = actions.createDiv({ cls: 'insights-card__fix-group' });

	const btn = group.createEl('button', {
		cls: hasFix ? 'insights-card__apply-btn' : 'insights-card__autofix-btn',
		text: label,
		attr: {
			title: hasFix
				? `Replace the cited lines with the suggested fix in ${editPath}. Cmd+Z to undo.`
				: `Ask the model to generate and apply a fix in ${editPath}. Cmd+Z to undo.`,
		},
	});

	const caret = group.createEl('button', {
		cls: hasFix
			? 'insights-card__apply-btn insights-card__fix-caret'
			: 'insights-card__autofix-btn insights-card__fix-caret',
		text: '▾',
		attr: { title: 'Customize fix with guidance' },
	});

	const guidancePane = card.createDiv({ cls: 'insights-card__guidance-pane is-hidden' });
	const guidanceInput = guidancePane.createEl('textarea', {
		cls: 'insights-card__guidance-input',
		attr: {
			placeholder: "Custom instructions (e.g. 'preserve tone', 'make more concise', 'use simpler words')",
			rows: '2',
		},
	});
	const submitGuidance = guidancePane.createEl('button', {
		cls: 'insights-card__guidance-submit',
		text: 'Apply with guidance',
	});

	const setBusy = (target: HTMLButtonElement, text: string) => {
		target.disabled = true;
		target.setText(text);
		target.addClass('is-busy');
	};
	const restoreBtn = (failed = false) => {
		btn.disabled = false;
		btn.removeClass('is-busy');
		btn.setText(failed ? (hasFix ? 'Apply failed — retry' : 'Auto-fix failed — retry') : label);
		caret.disabled = false;
	};
	const restoreSubmit = (failed = false) => {
		submitGuidance.disabled = false;
		submitGuidance.removeClass('is-busy');
		submitGuidance.setText(failed ? 'Failed — retry' : 'Apply with guidance');
	};

	const runFlow = async (guidance?: string): Promise<boolean> => {
		let fix: InsightFix | undefined = guidance ? undefined : insight.fix;
		let anchorForApply: string | undefined = insight.currentAnchorText;
		let anchorRangeForApply = { from: insight.source.from, to: insight.source.to };
		let strictAnchor = false;
		try {
			if (!fix) {
				const generated = await requestAutoFix({
					app,
					settings: getSettings(),
					insight,
					notePath: editPath,
					guidance,
				});
				if (!generated) return false;
				fix = generated.fix;
				anchorForApply = generated.anchorText;
				anchorRangeForApply = { from: generated.fix.from, to: generated.fix.to };
				strictAnchor = true;
			}
			const result = await applyFix(app, editPath, fix, {
				anchorText: anchorForApply,
				anchorRange: anchorRangeForApply,
				strictAnchor,
			});
			if (!result.ok) {
				console.warn('[insights] apply failed:', result.reason);
				return false;
			}
			onApplied?.(insight.id);
			return true;
		} catch (err) {
			console.warn('[insights] apply flow failed:', err);
			return false;
		}
	};

	btn.addEventListener('click', (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
		setBusy(btn, hasFix ? 'Applying…' : 'Generating fix…');
		caret.disabled = true;
		void runFlow().then((ok) => {
			if (!ok) restoreBtn(true);
		});
	});

	caret.addEventListener('click', (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
		const isOpen = !guidancePane.hasClass('is-hidden');
		if (isOpen) {
			guidancePane.addClass('is-hidden');
		} else {
			guidancePane.removeClass('is-hidden');
			setTimeout(() => guidanceInput.focus(), 0);
		}
	});

	submitGuidance.addEventListener('click', (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
		const guidance = guidanceInput.value.trim();
		if (!guidance) {
			guidanceInput.focus();
			return;
		}
		setBusy(submitGuidance, 'Working…');
		btn.disabled = true;
		caret.disabled = true;
		void runFlow(guidance).then((ok) => {
			if (!ok) {
				restoreSubmit(true);
				btn.disabled = false;
				caret.disabled = false;
			}
		});
	});

	guidanceInput.addEventListener('keydown', (evt) => {
		if (evt.key === 'Enter' && (evt.metaKey || evt.ctrlKey)) {
			evt.preventDefault();
			submitGuidance.click();
		}
	});
}

function shortPath(path: string): string {
	const slash = path.lastIndexOf('/');
	const base = slash >= 0 ? path.slice(slash + 1) : path;
	return base.replace(/\.md$/, '');
}

function citationLabel(app: App, insight: Insight, currentNotePath: string | null): string {
	const range =
		insight.source.from === insight.source.to
			? `L${insight.source.from}`
			: `L${insight.source.from}–${insight.source.to}`;
	const effective = resolveEffectivePath(app, insight, currentNotePath);
	if (!effective) return `↪ ? · ${range}`;
	const isCurrent =
		effective === currentNotePath ||
		(currentNotePath === null && effective === firstMarkdownPath(app));
	if (isCurrent) return `↪ this note · ${range}`;
	return `↪ ${effective} · ${range}`;
}

async function jumpFromInsight(
	app: App,
	insight: Insight,
	currentNotePath: string | null,
): Promise<void> {
	const path = resolveEffectivePath(app, insight, currentNotePath);
	if (!path) {
		console.warn('[insights] jump: no path resolved for insight', insight);
		return;
	}
	await jumpToPath(app, path, insight.source.from, insight.source.to);
}
