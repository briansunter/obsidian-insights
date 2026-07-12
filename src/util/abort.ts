/**
 * Neutral abort-error helpers shared by cancellation-aware code paths (qmd
 * spawning and the in-process lexical scan). Kept here — not in spawnQmd.ts —
 * so the QMD-free lexical scorer can detect/build AbortErrors without depending
 * on the QMD module.
 */

/** True for the standard AbortError shape (`err.name === 'AbortError'`). */
export function isAbortError(err: unknown): boolean {
	return err instanceof Error && err.name === 'AbortError';
}

/**
 * Build a standard AbortError for a fired AbortSignal. Prefers the signal's own
 * reason when the controller supplied an AbortError; otherwise synthesises one
 * so callers can always detect cancellation via `err.name === 'AbortError'`.
 */
export function createAbortError(signal: AbortSignal): Error {
	const reason = (signal as { reason?: unknown }).reason;
	if (reason instanceof Error && reason.name === 'AbortError') return reason;
	const err = new Error('The operation was aborted.');
	err.name = 'AbortError';
	return err;
}
