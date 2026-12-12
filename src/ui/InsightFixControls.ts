import type { App } from 'obsidian';
import type { Insight, InsightFix } from '../types';
import type { InsightsSettings } from '../settings';
import { applyFix } from './applyFix';
import { requestAutoFix } from '../agent/autoFix';
import { isAbortError } from '../util/abort';

export interface InsightCardHandle {
	dispose(): void;
}


interface FixButtonOptions {
	insight: Insight;
	app: App;
	editPath: string;
	currentNotePath: string | null;
	getSettings: () => InsightsSettings;
	onApplied?: (id: string) => void;
}

export function renderFixControls(
	card: HTMLElement,
	actions: HTMLElement,
	opts: FixButtonOptions,
): InsightCardHandle {
	const { insight, app, editPath, currentNotePath, getSettings, onApplied } = opts;
	const controller = new AbortController();
	let disposed = false;
	const dispose = (): void => {
		disposed = true;
		controller.abort();
	};
	// Only current-note fixes carry anchor text the apply step can verify. A
	// vault-note fix would edit another note by line number alone, so offer
	// Auto-fix (which re-reads the target and applies strictly) instead.
	const hasFix = !!insight.fix && insight.source.kind === 'current-note';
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
				? `Replace the cited lines with the suggested fix in ${editPath}. Use Undo to revert.`
				: `Ask the model to generate and apply a fix in ${editPath}. Use Undo to revert.`,
		},
	});

	const caret = group.createEl('button', {
		cls: hasFix
			? 'insights-card__apply-btn insights-card__fix-caret'
			: 'insights-card__autofix-btn insights-card__fix-caret',
		text: '▾',
		attr: { title: 'Customize fix with guidance', 'aria-label': 'Customize fix with guidance', 'aria-expanded': 'false' },
	});

	const guidancePane = card.createDiv({ cls: 'insights-card__guidance-pane is-hidden' });
	const guidanceInput = guidancePane.createEl('textarea', {
		cls: 'insights-card__guidance-input',
		attr: {
			'aria-label': 'Fix guidance',
			placeholder: "Custom instructions (e.g. 'preserve tone', 'make more concise', 'use simpler words')",
			rows: '2',
		},
	});
	const submitGuidance = guidancePane.createEl('button', {
		cls: 'insights-card__guidance-submit',
		text: 'Apply with guidance',
	});

	const feedback = card.createDiv( { cls: 'insights-fix-feedback', attr: { role: 'status' } });
	const setBusy = (target: HTMLButtonElement, text: string) => {
		feedback.setText('');
		target.disabled = true;
		target.setText(text);
		target.addClass('is-busy');
	};
	const restoreBtn = (failed = false) => {
		if (disposed) return;
		btn.disabled = false;
		btn.removeClass('is-busy');
		btn.setText(failed ? (hasFix ? 'Apply failed — retry' : 'Auto-fix failed — retry') : label);
		caret.disabled = false;
	};
	const restoreSubmit = (failed = false) => {
		if (disposed) return;
		submitGuidance.disabled = false;
		submitGuidance.removeClass('is-busy');
		submitGuidance.setText(failed ? 'Failed — retry' : 'Apply with guidance');
	};

	const runFlow = async (guidance?: string): Promise<boolean> => {
		let fix: InsightFix | undefined = guidance || !hasFix ? undefined : insight.fix;
		let anchorForApply = insight.fixAnchorText ?? (insight.currentAnchorText || undefined);
		let anchorRangeForApply = insight.fixAnchorText !== undefined && fix ? fix : insight.source;
		try {
			if (!fix) {
				const generated = await requestAutoFix({
					app,
					settings: getSettings(),
					insight,
					notePath: editPath,
					guidance,
					signal: controller.signal,
				});
				if (!generated || controller.signal.aborted) {
					if (!disposed) feedback.setText('No replacement was available. Refresh the insight or adjust its guidance.');
					return false;
				}
				fix = generated.fix;
				anchorForApply = generated.anchorText;
				anchorRangeForApply = generated.fix;
			}
			const result = await applyFix(app, editPath, fix, {
				anchorText: anchorForApply,
				anchorRange: anchorRangeForApply,
				strictAnchor: true,
				signal: controller.signal,
			});
			if (!result.ok) {
				if (controller.signal.aborted) return false;
				feedback.setText(result.reason);
				return false;
			}
			onApplied?.(insight.id);
			return true;
		} catch (err) {
			if (isAbortError(err) || controller.signal.aborted) return false;
			feedback.setText('Could not apply the fix. Try again.');
			console.warn('[insights] apply flow failed:', err);
			return false;
		}
	};

	btn.addEventListener('click', (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
		submitGuidance.disabled = true;
		setBusy(btn, hasFix ? 'Applying…' : 'Generating fix…');
		caret.disabled = true;
		void runFlow().then((ok) => {
			if (!ok && !disposed) {
				restoreBtn(true);
				submitGuidance.disabled = false;
			}
		});
	});

	caret.addEventListener('click', (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
		const isOpen = !guidancePane.hasClass('is-hidden');
		caret.setAttribute('aria-expanded', String(!isOpen));
		if (isOpen) {
			guidancePane.addClass('is-hidden');
		} else {
			guidancePane.removeClass('is-hidden');
			guidanceInput.focus();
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
			if (!ok && !disposed) {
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

	return { dispose };
}

function shortPath(path: string): string {
	const slash = path.lastIndexOf('/');
	const base = slash >= 0 ? path.slice(slash + 1) : path;
	return base.replace(/\.md$/, '');
}
