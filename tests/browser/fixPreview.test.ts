// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, Component, TFile } from 'obsidian';
import { requestAutoFix } from '../../src/agent/autoFix';
import { DEFAULT_SETTINGS } from '../../src/settings';
import type { Insight } from '../../src/types';
import { renderInsightCard } from '../../src/ui/InsightCard';
import { applyFix } from '../../src/ui/applyFix';
import { makeElement } from '../helpers/obsidianDom';

vi.mock('../../src/agent/autoFix', () => ({ requestAutoFix: vi.fn() }));
vi.mock('../../src/ui/applyFix', () => ({ applyFix: vi.fn() }));

const original = 'At the second pass, the citrus was easier to name.';
const fix = { from: 2, to: 2, newText: 'At 45°C, the citrus was easier to name.' };
const suggestion = { fix, anchorText: original };

function render(overrides: Partial<Insight> = {}, app = new App()) {
	const root = makeElement();
	document.body.appendChild(root);
	const insight: Insight = {
		id: 'id', title: 'Second pass', body: 'Use temperature.', category: 'improvement',
		confidence: 0.85, source: { kind: 'current-note', from: 2, to: 2 }, createdAt: 1,
		lastTouchedAt: 1, originalAnchorText: original, currentAnchorText: original,
		anchorDriftScore: 0, stale: false, ...overrides,
	};
	const applied = vi.fn();
	const handle = renderInsightCard(root, {
		insight, app, notePath: 'draft.md', parent: new Component(), onDismiss: vi.fn(),
		onApplied: applied, getSettings: () => DEFAULT_SETTINGS,
	});
	const button = (selector: string) => root.querySelector<HTMLButtonElement>(selector)!;
	const confirm = button('.insights-preview__actions .mod-cta');
	const review = root.querySelector<HTMLElement>('.insights-preview')!;
	return { root, button, confirm, review, applied, handle };
}

describe('fix preview', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		vi.mocked(applyFix).mockResolvedValue({ ok: true });
		vi.mocked(requestAutoFix).mockResolvedValue(suggestion);
	});

	afterEach(() => document.body.replaceChildren());

	it('offers a local comparison with changed words and keeps quick Apply', async () => {
		const { button, review, applied } = render({ fix, fixAnchorText: original });
		const preview = button('.insights-card__preview-btn');
		preview.click();
		expect(review.hidden).toBe(false);
		expect(review.querySelector('.insights-preview__before mark')?.textContent).toBe('the second pass');
		expect(review.querySelector('.insights-preview__after mark')?.textContent).toBe('45°C');
		expect(review.querySelector('.insights-preview__target')?.textContent).toBe('draft.md · L2');
		expect(requestAutoFix).not.toHaveBeenCalled();
		expect(applyFix).not.toHaveBeenCalled();
		review.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		expect(review.hidden).toBe(true);
		expect(document.activeElement).toBe(preview);
		button('.insights-card__apply-btn').click();
		await Promise.resolve();
		expect(applyFix).toHaveBeenCalledWith(expect.anything(), 'draft.md', fix,
			expect.objectContaining({ strictAnchor: true, anchorText: original }));
		expect(applied).toHaveBeenCalledWith('id');
	});

	it('requires review for deletions and renders an explicit deletion label', () => {
		const { button, review } = render({ fix: { ...fix, newText: '' }, fixAnchorText: original });
		button('.insights-card__apply-btn').click();
		expect(review.hidden).toBe(false);
		expect(review.textContent).toContain('Delete this line');
		expect(applyFix).not.toHaveBeenCalled();
	});

	it('generates once, renders literal text and applies only on confirmation', async () => {
		const proposal = { ...suggestion, fix: { ...fix, newText: '  <img src="example">\n**bold**' } };
		vi.mocked(requestAutoFix).mockResolvedValue(proposal);
		const { button, review, confirm } = render();
		button('.insights-card__autofix-btn').click();
		await Promise.resolve();
		expect(review.hidden).toBe(false);
		expect(review.querySelector('img')).toBeNull();
		expect(review.querySelector('.insights-preview__after .insights-preview__text')?.textContent).toBe(proposal.fix.newText);
		expect(applyFix).not.toHaveBeenCalled();
		confirm.click();
		confirm.click();
		expect(requestAutoFix).toHaveBeenCalledOnce();
		expect(applyFix).toHaveBeenCalledOnce();
		expect(applyFix).toHaveBeenCalledWith(expect.anything(), 'draft.md', proposal.fix,
			expect.objectContaining({ anchorText: original, strictAnchor: true }));
	});

	it('retains custom guidance on cancel and blocks late results from a cancelled request', async () => {
		let resolve!: (value: typeof suggestion) => void;
		vi.mocked(requestAutoFix).mockReturnValueOnce(new Promise((done) => { resolve = done; }));
		const { root, button, review } = render({ fix, fixAnchorText: original });
		button('.insights-card__fix-caret').click();
		const guidance = root.querySelector('textarea')!;
		guidance.value = 'Preserve tone';
		guidance.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true }));
		const firstCall = vi.mocked(requestAutoFix).mock.calls[0]![0];
		expect(firstCall.guidance).toBe('Preserve tone');
		button('.insights-fix-progress button').click();
		expect(firstCall.signal?.aborted).toBe(true);
		resolve(suggestion);
		await Promise.resolve();
		expect(review.hidden).toBe(true);
		expect(guidance.value).toBe('Preserve tone');
		button('.insights-card__guidance-submit').click();
		await Promise.resolve();
		expect(review.hidden).toBe(false);
		button('.insights-preview__actions button:last-child').click();
		expect(guidance.value).toBe('Preserve tone');
		expect(applyFix).not.toHaveBeenCalled();
	});

	it('uses a fresh Auto-fix for linked notes and keeps the preview visible after a failed edit', async () => {
		const app = new App();
		const file = new TFile('linked.md');
		vi.spyOn(app.vault, 'getAbstractFileByPath').mockReturnValue(file);
		const { button, review, confirm, root, applied } = render({
			source: { kind: 'vault-note', path: file.path, from: 2, to: 2 }, fix: { ...fix, newText: 'unsafe' },
		}, app);
		button('.insights-card__autofix-btn').click();
		await Promise.resolve();
		expect(requestAutoFix).toHaveBeenCalledWith(expect.objectContaining({ notePath: file.path }));
		expect(review.textContent).toContain(original);
		expect(review.textContent).not.toContain('unsafe');
		expect(review.textContent).toContain('linked.md · L2');
		vi.mocked(applyFix).mockResolvedValue({ ok: false, reason: 'Lines changed' });
		confirm.click();
		await Promise.resolve();
		expect(applied).not.toHaveBeenCalled();
		expect(root.querySelector('.insights-fix-feedback')?.textContent).toBe('Lines changed');
		expect(review.hidden).toBe(false);
	});

	it('rejects a fix with no captured target before offering to apply it', async () => {
		const { button, root, review } = render({ fix });
		button('.insights-card__apply-btn').click();
		await vi.waitFor(() => expect(root.querySelector('.insights-fix-feedback')?.textContent).toContain('unavailable'));
		expect(review.hidden).toBe(true);
		expect(applyFix).not.toHaveBeenCalled();
	});

	it('leaves focus in the editor when a generated preview arrives', async () => {
		const { button, review } = render();
		const editor = document.body.appendChild(document.createElement('textarea'));
		button('.insights-card__autofix-btn').click();
		editor.focus();
		await Promise.resolve();
		expect(review.hidden).toBe(false);
		expect(document.activeElement).toBe(editor);
	});
});
