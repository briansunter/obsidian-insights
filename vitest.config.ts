import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		environment: 'node',
		include: ['tests/unit/**/*.test.ts', 'tests/browser/**/*.test.ts'],
		coverage: {
			provider: 'v8',
			reporter: ['text', 'json', 'html'],
			include: ['src/**/*.ts'],
			exclude: [
				'src/main.ts',
				'src/settings.ts',
				'src/ui/**',
				'src/agent/AgentClient.ts',
				'src/agent/autoFix.ts',
				'src/agent/provider.ts',
				'src/agent/tools/searchVaultQmd.ts',
				'src/agent/tools/readNote.ts',
				'src/agent/tools/listBacklinks.ts',
				'src/agent/tools/listOutgoingLinks.ts',
				'src/agent/tools/getNoteMetadata.ts',
				'src/agent/tools/findNotesByTag.ts',
				'src/agent/tools/listRecentNotes.ts',
				'src/agent/tools/index.ts',
				'src/util/nodeFetch.ts',
				'src/runner/EditorWatcher.ts',
				'src/runner/InsightsRunner.ts',
			],
			thresholds: {
				lines: 95,
				functions: 95,
				branches: 90,
				statements: 95,
			},
		},
		alias: {
			obsidian: new URL('./tests/__mocks__/obsidian.ts', import.meta.url).pathname,
		},
	},
});
