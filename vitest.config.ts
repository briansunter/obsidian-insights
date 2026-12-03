import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		environment: 'node',
		setupFiles: ['./tests/setup.ts'],
		include: ['tests/unit/**/*.test.ts', 'tests/browser/**/*.test.ts'],
		coverage: {
			provider: 'v8',
			reporter: ['text', 'json', 'html'],
			include: ['src/**/*.ts'],
			thresholds: {
				// These thresholds cover every production module, including the
				// Obsidian UI and provider integrations. The previous 95% gate only
				// measured a hand-picked subset and overstated project coverage.
				lines: 65,
				functions: 60,
				branches: 55,
				statements: 65,
			},
		},
		alias: {
			obsidian: new URL('./tests/__mocks__/obsidian.ts', import.meta.url).pathname,
		},
	},
});
