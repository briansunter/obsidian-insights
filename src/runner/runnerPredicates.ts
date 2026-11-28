import type { DiffHunk } from '../util/textDiff';
import type { InsightFix } from '../types';

/**
 * Returns true when every hunk in `hunks` is covered by at least one range in `ranges`.
 *
 * A pure-deletion hunk has newTo = newFrom - 1, meaning it inserts nothing on the new side.
 * Such a hunk is "at position" newFrom - 1 (the line before the deleted content).  We treat it
 * as covered only when that position falls strictly inside a range (from <= pos <= to).
 *
 * A normal hunk (newFrom <= newTo) is covered when its entire span fits inside a range.
 */
export function hunksCoveredByRanges(
	hunks: DiffHunk[],
	ranges: Array<{ from: number; to: number }>,
): boolean {
	return hunks.every((h) => {
		if (h.newTo < h.newFrom) {
			// Pure-deletion hunk: position is the line preceding the deleted block.
			const pos = h.newFrom - 1;
			return ranges.some((r) => pos >= r.from && pos <= r.to);
		}
		return ranges.some((r) => h.newFrom >= r.from && h.newTo <= r.to);
	});
}

/**
 * Defense-in-depth commit guard: a run may only commit while the note it was
 * generated for is still the active Markdown note.
 *
 * `activeNotePath` is the path of the current Markdown note, resolved in order
 * by `InsightsRunner.activeNotePath`: the focused MarkdownView; otherwise the
 * most recently active leaf in the root split (so a sidebar-focused manual
 * "Generate" still resolves its main-pane note); otherwise the workspace's
 * active editor file. It is null when no Markdown note can be identified.
 *
 * When the user switches notes, an in-flight run for the previous note must not
 * be allowed to replace the sidebar — even if that previous note is still open
 * in another leaf, or its editor can no longer be found. In both of those cases
 * `activeNotePath` differs from the run's note (it is the new note, or null),
 * so the stale run is blocked from committing.
 */
export function isRunForActiveNote(
	runNotePath: string,
	activeNotePath: string | null,
): boolean {
	return activeNotePath !== null && runNotePath === activeNotePath;
}

/**
 * Returns true when an automatic full run must be skipped because a prior full
 * run for the same note is still within its cooldown window.
 *
 * Cooldown is per note path: a full run on note A records A's timestamp only,
 * so it never blocks a first full run for note B (B has no recorded timestamp,
 * i.e. `lastFullAt <= 0`). A repeat automatic run for the same note is skipped
 * until its `cooldownMs` elapses. force/manual runs never consult this gate —
 * the caller short-circuits on `force` before calling — and a disabled cooldown
 * (`cooldownMs <= 0`) never blocks. `now - lastFullAt` is compared with `<` so a
 * run exactly at the cooldown boundary is permitted (not skipped).
 */
export function isFullRunOnCooldown(
	lastFullAt: number,
	now: number,
	cooldownMs: number,
): boolean {
	if (lastFullAt <= 0 || cooldownMs <= 0) return false;
	return now - lastFullAt < cooldownMs;
}

/**
 * True when a current-note source range satisfies the anchor invariants both
 * commit paths enforce: `from >= 1`, `to >= from`, and `to` within the note's
 * line count. Pure and shared by commitFull and commitRevise so the two paths
 * cannot drift on what a valid anchor range means.
 *
 * A range whose `from` is past the line count is always rejected too: with
 * `to >= from`, `to` then exceeds the line count, so the `to <= lineCount`
 * clause catches it — matching the bound check commitRevise has always applied.
 */
export function isValidCurrentNoteRange(
	range: { from: number; to: number },
	lineCount: number,
): boolean {
	return Number.isInteger(range.from) && Number.isInteger(range.to) && range.from >= 1 && range.to >= range.from && range.to <= lineCount;
}

/**
 * True when an InsightFix's `{ from, to }` range fits the active note at commit
 * time: `from >= 1`, `to >= from`, and `to <= lineCount`. The same line-range
 * invariants as `isValidCurrentNoteRange`, named for the fix so call sites read
 * their intent; `newText`/`description` are not consulted — only the cited range.
 *
 * Only current-note fixes are bounded here. A vault-note insight's fix may edit
 * the vault note it points at, so its range is never compared to the active
 * note's line count — vault-note fixes pass through untouched.
 */
export function isValidCurrentNoteFixRange(
	fix: Pick<InsightFix, 'from' | 'to'>,
	lineCount: number,
): boolean {
	return isValidCurrentNoteRange(fix, lineCount);
}
