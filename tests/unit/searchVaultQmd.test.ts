import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { App } from 'obsidian';

// Keep the real error classes and isAbortError; only stub qmdQuery so we can
// drive each exit path (abort, not-installed, run error) deterministically.
vi.mock('../../src/util/spawnQmd', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../../src/util/spawnQmd')>();
	return { ...actual, qmdQuery: vi.fn() };
});

import { searchVaultQmd, type QmdToolDeps } from '../../src/agent/tools/searchVaultQmd';
import {
	qmdQuery,
	QmdNotInstalledError,
	QmdRunError,
	isAbortError,
} from '../../src/util/spawnQmd';

const mockedQmdQuery = vi.mocked(qmdQuery);

function makeApp(): App {
	return {
		vault: {
			adapter: { getBasePath: () => '/vault' },
			getMarkdownFiles: () => [],
			cachedRead: async () => '',
		},
		metadataCache: { getFileCache: () => null },
	} as unknown as App;
}

function makeDeps(overrides: Partial<QmdToolDeps> = {}): QmdToolDeps {
	return {
		app: makeApp(),
		binary: 'qmd',
		maxFiles: 100,
		maxFileSizeKb: 500,
		getFailures: () => 0,
		bumpFailure: vi.fn(),
		resetFailures: vi.fn(),
		onUnavailable: vi.fn(),
		...overrides,
	};
}

async function exec(deps: QmdToolDeps, query = 'q', limit = 5): Promise<unknown> {
	const toolDef = searchVaultQmd(deps);
	return toolDef.execute({ query, limit }, { toolCallId: 't', messages: [] });
}

interface LexicalResult {
	ok: boolean;
	backend: string;
	fallbackReason: string;
	hits: unknown[];
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('searchVaultQmd cancellation vs fallback', () => {
	it('rethrows an AbortError instead of falling back to lexical', async () => {
		const abortErr = new Error('aborted');
		abortErr.name = 'AbortError';
		mockedQmdQuery.mockRejectedValueOnce(abortErr);
		expect(isAbortError(abortErr)).toBe(true);

		const deps = makeDeps();
		await expect(exec(deps)).rejects.toMatchObject({ name: 'AbortError' });

		// Cancellation must not trigger any backend-degradation side-effects.
		expect(deps.onUnavailable).not.toHaveBeenCalled();
		expect(deps.bumpFailure).not.toHaveBeenCalled();
		expect(deps.resetFailures).not.toHaveBeenCalled();
	});

	it('does not start lexical fallback when already aborted and no vault path exists', async () => {
		const controller = new AbortController();
		controller.abort();
		const deps = makeDeps({
			signal: controller.signal,
			app: {
				...makeApp(),
				vault: { adapter: {} },
			} as unknown as App,
		});

		await expect(exec(deps)).rejects.toMatchObject({ name: 'AbortError' });
		expect(mockedQmdQuery).not.toHaveBeenCalled();
		expect(deps.bumpFailure).not.toHaveBeenCalled();
	});

	it('falls back to lexical when qmd is not installed', async () => {
		mockedQmdQuery.mockRejectedValueOnce(new QmdNotInstalledError());

		const deps = makeDeps();
		const result = (await exec(deps)) as LexicalResult;

		expect(result.backend).toBe('lexical');
		expect(result.fallbackReason).toBe('qmd-not-installed');
		expect(deps.onUnavailable).toHaveBeenCalledTimes(1);
		expect(deps.bumpFailure).not.toHaveBeenCalled();
	});

	it('falls back to lexical on timeout / nonzero exit / invalid JSON (QmdRunError)', async () => {
		mockedQmdQuery.mockRejectedValueOnce(new QmdRunError('qmd timed out after 5000ms', null));

		const deps = makeDeps();
		const result = (await exec(deps)) as LexicalResult;

		expect(result.backend).toBe('lexical');
		expect(result.fallbackReason).toMatch(/^qmd-error:/);
		// Run errors bump the failure counter but, under threshold, stay on qmd.
		expect(deps.bumpFailure).toHaveBeenCalledTimes(1);
		expect(deps.onUnavailable).not.toHaveBeenCalled();
	});

	it('forwards the run signal to qmdQuery', async () => {
		mockedQmdQuery.mockResolvedValueOnce([]);
		const controller = new AbortController();
		await exec(makeDeps({ signal: controller.signal }));

		expect(mockedQmdQuery).toHaveBeenCalledWith(
			expect.objectContaining({ signal: controller.signal }),
		);
	});
});
