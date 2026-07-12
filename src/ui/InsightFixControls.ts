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
					signal: controller.signal,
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
				signal: controller.signal,
			});
			if (!result.ok) {
				if (controller.signal.aborted) return false;
				console.warn('[insights] apply failed:', result.reason);
				return false;
			}
			onApplied?.(insight.id);
			return true;
		} catch (err) {
			if (isAbortError(err) || controller.signal.aborted) return false;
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

	return { dispose };
}

function shortPath(path: string): string {
	const slash = path.lastIndexOf('/');
	const base = slash >= 0 ? path.slice(slash + 1) : path;
	return base.replace(/\.md$/, '');
}
