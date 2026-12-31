import { Notice, type App } from 'obsidian';
import type { Insight } from '../types';
import type { InsightsSettings } from '../settings';
import { applyFix } from './applyFix';
import { requestAutoFix } from '../agent/autoFix';
import { lineLabel, renderFixPreview, type FixPreview } from './fixPreview';
import { isAbortError } from '../util/abort';

export interface InsightCardHandle {
	dispose(): void;
}

interface FixButtonOptions {
	insight: Insight;
	app: App;
	editPath: string;
	currentNotePath: string | null;
	viewSignal?: AbortSignal;
	getSettings: () => InsightsSettings;
	onApplied?: (id: string) => void;
}

export function renderFixControls(
	card: HTMLElement,
	actions: HTMLElement,
	opts: FixButtonOptions,
): InsightCardHandle {
	const { insight, app, editPath, currentNotePath, getSettings, onApplied } = opts;
	// Only the current draft has a snapshot from the original run. Linked
	// notes always go through Auto-fix, which reads and verifies their text.
	const fix = insight.source.kind === 'current-note' ? insight.fix : undefined;
	const { fixAnchorText } = insight;
	const isOtherNote = editPath !== currentNotePath;
	const stored = fix && fixAnchorText !== undefined
		? { fix, anchorText: fixAnchorText } : null;
	const quickApply = stored && !isOtherNote && stored.fix.newText.trim().length > 0 ? stored : null;
	let pending: AbortController | null = null;
	let disposed = false;

	const preview = quickApply ? actions.createEl('button', {
		cls: 'insights-card__preview-btn', text: 'Preview',
		attr: { title: 'Compare the original and proposed text' },
	}) : null;
	const group = actions.createDiv({ cls: 'insights-card__fix-group' });
	const label = quickApply
		? quickApply.fix.description ? `Apply: ${quickApply.fix.description}` : `Apply fix (${lineLabel(quickApply.fix)})`
		: fix ? `Preview fix (${lineLabel(fix)})` : 'Auto-fix';
	const buttonClass = fix ? 'insights-card__apply-btn' : 'insights-card__autofix-btn';
	const btn = group.createEl('button', {
		cls: buttonClass,
		text: isOtherNote ? `${label} → ${shortPath(editPath)}` : label,
		attr: {
			title: quickApply ? `${label} in ${editPath}. Use Undo to revert.`
				: fix ? `Review the change in ${editPath}`
				: `Generate a fix for ${editPath} and review it before applying`,
		},
	});
	const caret = group.createEl('button', {
		cls: `${buttonClass} insights-card__fix-caret`,
		text: '▾',
		attr: { title: 'Customize fix with guidance', 'aria-label': 'Customize fix with guidance', 'aria-expanded': 'false' },
	});

	const guidancePane = card.createDiv({ cls: 'insights-card__guidance-pane' });
	guidancePane.hidden = true;
	const guidanceInput = guidancePane.createEl('textarea', {
		cls: 'insights-card__guidance-input',
		attr: { 'aria-label': 'Fix guidance', placeholder: 'Keep my tone, shorten the sentence…', rows: '2' },
	});
	const submit = guidancePane.createEl('button', {
		cls: 'insights-card__guidance-submit', text: 'Preview with guidance',
	});
	const progress = card.createDiv({ cls: 'insights-fix-progress' });
	progress.hidden = true;
	const progressLabel = progress.createSpan({ attr: { role: 'status' } });
	const stop = progress.createEl('button', { text: 'Cancel' });
	const review = card.createDiv({ cls: 'insights-preview' });
	review.hidden = true;
	const comparison = review.createDiv({
		cls: 'insights-preview__comparison',
		attr: { role: 'region', 'aria-label': 'Review proposed edit', tabindex: '0' },
	});
	const row = review.createDiv({ cls: 'insights-preview__actions' });
	const confirm = row.createEl('button', { cls: 'mod-cta', text: 'Apply fix' });
	const cancel = row.createEl('button', { text: 'Cancel' });
	const feedback = card.createDiv({ cls: 'insights-fix-feedback', attr: { role: 'status' } });

	const showActions = (show: boolean) => {
		group.hidden = !show;
		if (preview) preview.hidden = !show;
		guidancePane.hidden = !show || caret.getAttribute('aria-expanded') !== 'true';
	};

	const apply = async (proposal: FixPreview) => {
		if (pending || disposed) return;
		pending = new AbortController();
		const { signal } = pending;
		feedback.empty();
		showActions(false);
		progress.hidden = false;
		progressLabel.setText('Applying…');
		stop.hidden = true;
		row.hidden = true;
		// Opening a linked note can synchronously remove the originating card.
		// Once its confirmed edit starts, only closing the sidebar cancels it.
		const editSignal = isOtherNote && opts.viewSignal ? opts.viewSignal : signal;
		let failure: string;
		try {
			const result = await applyFix(app, editPath, proposal.fix, {
				anchorText: proposal.anchorText, strictAnchor: true,
				signal: editSignal, queuedSignal: signal,
			});
			failure = result.ok ? '' : result.reason;
		} catch (err) {
			failure = 'Could not apply the fix. Try again.';
			if (!isAbortError(err)) console.warn('[insights] apply failed:', err);
		}
		if (!failure) {
			progress.hidden = true;
			review.hidden = true;
			onApplied?.(insight.id);
			return;
		}
		if (editSignal.aborted) return;
		if (disposed) {
			new Notice(`Insights · ${editPath} — ${failure}`);
			return;
		}
		const ownsFocus = card.contains(card.ownerDocument.activeElement);
		feedback.setText(failure);
		pending = null;
		progress.hidden = true;
		row.hidden = false;
		showActions(review.hidden);
		if (ownsFocus) (review.hidden ? btn : cancel).focus();
	};

	const requestPreview = async (origin: HTMLButtonElement, guidance?: string) => {
		if (pending || disposed) return;
		const controller = new AbortController();
		pending = controller;
		const { signal } = controller;
		const generate = !fix || !!guidance;
		feedback.empty();
		showActions(false);
		progress.hidden = false;
		stop.hidden = false;
		progressLabel.setText(generate ? 'Generating fix…' : 'Loading preview…');
		stop.focus();
		const restore = () => {
			const ownsFocus = card.contains(card.ownerDocument.activeElement);
			controller.abort();
			confirm.onclick = null;
			stop.onclick = null;
			cancel.onclick = null;
			pending = null;
			progress.hidden = true;
			review.hidden = true;
			comparison.empty();
			showActions(true);
			if (ownsFocus) origin.focus();
		};
		stop.onclick = restore;
		cancel.onclick = restore;
		try {
			const proposal = generate
				? await requestAutoFix({ app, settings: getSettings(), insight, notePath: editPath, guidance, signal })
				: stored;
			if (signal.aborted) return;
			if (!proposal) {
				feedback.setText(generate ? 'No replacement was available. Adjust the guidance or try again.'
					: 'The cited lines are unavailable. Regenerate insights.');
				restore();
				return;
			}
			// Never steal focus from the editor when an asynchronous request completes.
			const ownsFocus = card.ownerDocument.activeElement === stop;
			renderFixPreview(comparison, editPath, proposal);
			confirm.setText(proposal.fix.newText === '' ? 'Apply deletion' : 'Apply fix');
			confirm.onclick = () => {
				if (!review.hidden && !row.hidden) void apply(proposal);
			};
			pending = null;
			progress.hidden = true;
			review.hidden = false;
			comparison.scrollTop = 0;
			if (ownsFocus) comparison.focus();
		} catch (err) {
			if (signal.aborted) return;
			restore();
			if (!isAbortError(err)) feedback.setText('Could not load the preview. Try again.');
		}
	};

	btn.onclick = () => { void (quickApply ? apply(quickApply) : requestPreview(btn)); };
	if (preview) preview.onclick = () => { void requestPreview(preview); };
	caret.onclick = () => {
		guidancePane.hidden = !guidancePane.hidden;
		caret.setAttribute('aria-expanded', String(!guidancePane.hidden));
		if (!guidancePane.hidden) guidanceInput.focus();
	};
	submit.onclick = () => {
		const guidance = guidanceInput.value.trim();
		if (guidance) void requestPreview(submit, guidance);
		else guidanceInput.focus();
	};
	guidanceInput.onkeydown = (evt) => {
		if (evt.key === 'Enter' && (evt.metaKey || evt.ctrlKey) && !evt.isComposing) {
			evt.preventDefault();
			submit.click();
		} else if (evt.key === 'Escape') {
			evt.stopPropagation();
			caret.click();
			caret.focus();
		}
	};
	review.onkeydown = (evt) => {
		if (evt.key === 'Escape' && !pending) {
			evt.stopPropagation();
			cancel.click();
		}
	};

	return {
		dispose() {
			disposed = true;
			pending?.abort();
			confirm.onclick = null;
			stop.onclick = null;
			cancel.onclick = null;
		},
	};
}

function shortPath(path: string): string {
	return path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
}
