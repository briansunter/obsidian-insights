import type { ThinkingStep } from '../types';

export function renderThinkingPanel(
	container: HTMLElement,
	state: { steps: ThinkingStep[]; expanded: boolean; busy: boolean },
	onToggle: () => void,
): void {
	container.hidden = !state.busy && state.steps.length === 0;
	if (container.hidden) {
		container.empty();
		return;
	}
	container.addClass('insights-thinking-panel');
	let header = container.querySelector<HTMLButtonElement>('.insights-thinking-panel__header');
	if (!header) {
		header = container.createEl('button', { cls: 'insights-thinking-panel__header' });
		header.addEventListener('click', onToggle);
		header.createSpan({ cls: 'insights-thinking-panel__chevron' });
		header.createSpan({ cls: 'insights-thinking-panel__label' });
	}
	header.setAttribute('aria-expanded', String(state.expanded));
	header.firstElementChild!.textContent = state.expanded ? '▾' : '▸';
	header.lastElementChild!.textContent = buildHeaderLabel(state.steps, state.busy, state.steps[state.steps.length - 1]);
	container.querySelector('.insights-thinking-panel__list')?.remove();
	if (!state.expanded) return;

	const list = container.createDiv({ cls: 'insights-thinking-panel__list' });
	if (state.steps.length === 0) {
		list.createDiv({
			cls: 'insights-thinking-panel__empty',
			text: 'No agent activity yet for this run.',
		});
		return;
	}

	for (const step of state.steps) {
		renderStep(list, step);
	}
}

function buildHeaderLabel(steps: ThinkingStep[], busy: boolean, last?: ThinkingStep): string {
	if (busy && last) {
		switch (last.kind) {
			case 'tool-call':
				return `Calling ${last.tool}…`;
			case 'tool-result':
				return `Got ${last.summary} from ${last.tool}`;
			case 'mode':
				return `${labelForMode(last.mode)} (${last.reason})`;
			case 'prompt':
				return `Sent prompt (~${last.estimatedTokens} tokens)`;
			case 'text':
				return 'Thinking…';
			case 'ops':
				return `Applied ops: -${last.drop} ~${last.update} +${last.add}`;
			case 'error':
				return `Error: ${last.message.slice(0, 60)}`;
			default:
				return 'Working…';
		}
	}
	if (steps.length === 0) return 'Thinking';
	const tools = steps.filter((s) => s.kind === 'tool-call').length;
	const calls = `${tools} tool call${tools === 1 ? '' : 's'}`;
	const ops = steps.find((s) => s.kind === 'ops');
	if (ops && ops.kind === 'ops') {
		return `Run activity · ${calls} · ${ops.add} added, ${ops.update} updated, ${ops.drop} dropped`;
	}
	return `Run activity · ${calls}`;
}

function labelForMode(mode: string): string {
	switch (mode) {
		case 'full': return 'Full regenerate';
		case 'revise': return 'Incremental revise';
		case 'reanchor-only': return 'Re-anchor only';
		default: return mode;
	}
}

function renderStep(parent: HTMLElement, step: ThinkingStep): void {
	const row = parent.createDiv({ cls: `insights-thinking-step kind-${step.kind}` });
	row.createSpan({
		cls: 'insights-thinking-step__time',
		text: formatTime(step.at),
	});
	const body = row.createDiv({ cls: 'insights-thinking-step__body' });

	switch (step.kind) {
		case 'mode':
			body.createSpan({ cls: 'badge mode', text: labelForMode(step.mode) });
			body.createSpan({ text: ' ' + step.reason });
			break;
		case 'prompt':
			body.createSpan({ cls: 'badge', text: 'prompt' });
			body.createSpan({
				text: ` ~${step.estimatedTokens} tokens · ${step.hunks} hunks · ${step.existing} existing insights`,
			});
			break;
		case 'tool-call':
			body.createSpan({ cls: 'badge tool', text: 'tool' });
			body.createSpan({ text: ' ' });
			body.createEl('code', { text: step.tool });
			body.createSpan({ text: ' ' + truncate(JSON.stringify(step.args ?? {}), 140) });
			break;
		case 'tool-result':
			body.createSpan({
				cls: 'badge ' + (step.ok ? 'ok' : 'fail'),
				text: step.ok ? '←' : 'error',
			});
			body.createSpan({ text: ' ' });
			body.createEl('code', { text: step.tool });
			body.createSpan({ text: ' ' + truncate(step.summary, 200) });
			break;
		case 'text':
			body.createSpan({ cls: 'badge', text: 'text' });
			body.createDiv({
				cls: 'insights-thinking-step__text',
				text: truncate(step.text, 600),
			});
			break;
		case 'ops':
			body.createSpan({ cls: 'badge ops', text: 'ops' });
			body.createSpan({
				text: ` add ${step.add} · update ${step.update} · drop ${step.drop} · rejected ${step.rejected}`,
			});
			break;
		case 'error':
			body.createSpan({ cls: 'badge fail', text: 'error' });
			body.createSpan({ text: ' ' + step.message });
			break;
		case 'finish':
			body.createSpan({ cls: 'badge ok', text: 'finish' });
			body.createSpan({ text: ` ${step.durationMs}ms` });
			break;
	}
}

function formatTime(ts: number): string {
	const d = new Date(ts);
	return d
		.toLocaleTimeString(undefined, { hour12: false })
		.replace(/^(\d):/, '0$1:');
}

function truncate(s: string, n: number): string {
	if (s.length <= n) return s;
	return s.slice(0, n - 1) + '…';
}
