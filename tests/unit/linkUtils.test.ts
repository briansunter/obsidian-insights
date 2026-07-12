import { describe, it, expect } from 'vitest';
import { stripSubpath } from '../../src/agent/tools/linkUtils';

describe('stripSubpath', () => {
	it('returns the link unchanged when there is no suffix', () => {
		expect(stripSubpath('Note Name')).toBe('Note Name');
	});

	it('strips a hash subpath', () => {
		expect(stripSubpath('Note Name#heading')).toBe('Note Name');
	});

	it('strips a pipe alias', () => {
		expect(stripSubpath('Note Name|alias')).toBe('Note Name');
	});

	it('strips at the earlier delimiter when both are present (hash first)', () => {
		// '#' at index 9, '|' later → end bounded by the hash.
		expect(stripSubpath('Note Name#heading|alias')).toBe('Note Name');
	});

	it('strips at the earlier delimiter when both are present (pipe first)', () => {
		// '|' at index 9, '#' later → end bounded by the pipe.
		expect(stripSubpath('Note Name|alias#heading')).toBe('Note Name');
	});
});
