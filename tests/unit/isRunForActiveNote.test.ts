import { describe, it, expect } from 'vitest';
import { isRunForActiveNote } from '../../src/runner/InsightsRunner';

/**
 * Regression coverage for the active-note run-switch race.
 *
 * When the user switches notes, an in-flight run for the previous note must not
 * be able to commit. The commit guard in InsightsRunner blocks a run unless its
 * note is still the active Markdown note. `isRunForActiveNote` is the pure
 * decision behind that guard — a path-equality check only. Resolving *which*
 * note is active (focused MarkdownView, else the root-split most-recent leaf,
 * else the active editor file) is the runner's job, exercised in
 * `InsightsRunner.activeNote.test.ts`. These cases enumerate the race scenarios
 * the decision must handle: the prior note still open in another leaf, and the
 * prior note's editor no longer findable.
 */
describe('isRunForActiveNote', () => {
	it('allows a run to commit when its note is still the active note', () => {
		// Same-note edit and manual regenerate both land here. For a sidebar-
		// focused manual "Generate" the runner resolves the main-pane note
		// upstream; once resolved to the run's path, this gate lets it through.
		expect(isRunForActiveNote('a.md', 'a.md')).toBe(true);
	});

	it('blocks a stale run when the active note has changed', () => {
		// The prior note 'a.md' may still be open in a background leaf, but the
		// user switched to 'b.md'. 'a.md' is no longer the active note, so the
		// stale result must not replace the sidebar.
		expect(isRunForActiveNote('a.md', 'b.md')).toBe(false);
	});

	it('blocks a stale run when no Markdown note is active', () => {
		// The prior note's editor can no longer be found (note closed, or the
		// active leaf is non-Markdown). Either way the run's note is not active.
		// This is also why the runner must resolve the root-split leaf before
		// calling — an unresolved (null) active note always blocks.
		expect(isRunForActiveNote('a.md', null)).toBe(false);
	});

	it('is path-sensitive (a shared suffix is not a match)', () => {
		expect(isRunForActiveNote('folder/a.md', 'a.md')).toBe(false);
	});

	it('does not match when both paths are null', () => {
		// A run is only ever active against a real note path; a null active note
		// never satisfies the guard, even for an empty run path.
		expect(isRunForActiveNote('', null)).toBe(false);
	});
});
