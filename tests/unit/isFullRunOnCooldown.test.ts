import { describe, it, expect } from 'vitest';
import { isFullRunOnCooldown } from '../../src/runner/InsightsRunner';

/**
 * Regression coverage for the full-run cooldown scope.
 *
 * `isFullRunOnCooldown` is the pure decision behind the per-note cooldown gate
 * in InsightsRunner.run: an automatic full run for a note is skipped only while
 * that same note's own cooldown window is still open. The runner looks up the
 * timestamp per note path before calling this, so a "no prior full run for this
 * note" note reaches the helper with `lastFullAt <= 0` and is never blocked —
 * that is how note B escapes note A's cooldown. These cases pin the predicate's
 * boundary behaviour independently of Date.now() and the runner's wiring.
 */
describe('isFullRunOnCooldown', () => {
	it('blocks a repeat run while the note is still within its cooldown', () => {
		// lastFullAt=1000, now=1050 → 50ms elapsed < 100ms cooldown → blocked.
		expect(isFullRunOnCooldown(1000, 1050, 100)).toBe(true);
	});

	it('permits a run once the cooldown has elapsed', () => {
		// now=1150 → 150ms elapsed >= 100ms cooldown → not blocked.
		expect(isFullRunOnCooldown(1000, 1150, 100)).toBe(false);
	});

	it('permits a run exactly at the cooldown boundary', () => {
		// now=1100 → elapsed == cooldown; the `<` comparison means boundary runs.
		expect(isFullRunOnCooldown(1000, 1100, 100)).toBe(false);
	});

	it('never blocks a note with no prior full run (note B after note A)', () => {
		// A note with no recorded full-run timestamp reaches the gate as 0. This is
		// the predicate-level guarantee that note B is not blocked by note A.
		expect(isFullRunOnCooldown(0, 1500, 100)).toBe(false);
	});

	it('never blocks when the cooldown is disabled', () => {
		// cooldownMs <= 0 means "no cooldown"; a recent full run must not block.
		expect(isFullRunOnCooldown(1000, 1001, 0)).toBe(false);
		expect(isFullRunOnCooldown(1000, 1001, -5)).toBe(false);
	});

	it('is robust to a malformed (negative) recorded timestamp', () => {
		expect(isFullRunOnCooldown(-1, 1500, 100)).toBe(false);
	});
});
