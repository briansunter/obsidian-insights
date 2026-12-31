import type { InsightFix } from '../types';

export interface FixPreview {
	fix: InsightFix;
	anchorText: string;
}

export function lineLabel({ from, to }: InsightFix): string {
	return from === to ? `L${from}` : `L${from}–${to}`;
}

/** Highlight just the changed words for a typical single replacement. Bound the
 * token arrays for very large edits, which still show in full as plain text. */
function changedText(before: string, after: string) {
	if (before.length + after.length > 16_000) return { prefix: '', suffix: '', before, after };
	const words = (text: string) => text.match(/[\p{L}\p{N}\p{M}_]+|\s+|./gu) ?? [];
	const a = words(before);
	const b = words(after);
	const limit = Math.min(a.length, b.length);
	let start = 0;
	let end = 0;
	while (start < limit && a[start] === b[start]) start++;
	while (start + end < limit && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
	return {
		prefix: a.slice(0, start).join(''),
		suffix: a.slice(a.length - end).join(''),
		before: a.slice(start, a.length - end).join(''),
		after: b.slice(start, b.length - end).join(''),
	};
}

export function renderFixPreview(container: HTMLElement, path: string, { fix, anchorText }: FixPreview): void {
	container.empty();
	container.createDiv({ cls: 'insights-preview__target', text: `${path} · ${lineLabel(fix)}` });
	const diff = changedText(anchorText, fix.newText);
	for (const side of ['before', 'after'] as const) {
		const section = container.createDiv({ cls: `insights-preview__${side}` });
		section.createEl('strong', { text: side === 'before' ? 'Original' : 'Proposed' });
		const text = section.createDiv({ cls: 'insights-preview__text' });
		if (side === 'after' && fix.newText === '') {
			text.createEl('em', { text: fix.from === fix.to ? 'Delete this line' : 'Delete these lines' });
		} else if (side === 'before' && !anchorText) {
			text.createEl('em', { text: 'Blank line' });
		} else {
			text.append(diff.prefix);
			if (diff[side]) text.createEl('mark', { text: diff[side] });
			text.append(diff.suffix);
		}
	}
}
