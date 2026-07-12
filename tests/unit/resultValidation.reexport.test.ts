import { describe, it, expect } from 'vitest';

import {
	cleanInsights,
	cleanUpdates,
	extractObservedPaths,
} from '../../src/agent/AgentClient';
import * as resultValidation from '../../src/agent/resultValidation';

/**
 * This refactor extracted cleanInsights, cleanUpdates, and extractObservedPaths
 * out of AgentClient into resultValidation. AgentClient re-exports them so
 * existing callers and tests keep importing from the same path. These tests pin
 * that contract: the symbols exported by AgentClient must be the very same
 * function objects that live in resultValidation (a true re-export, not a copy
 * or re-definition), so behavior — including malformed-input handling, warnings,
 * and ADR-0004 provenance filtering — is shared byte-for-byte.
 */
describe('AgentClient re-exports resultValidation helpers', () => {
	it('cleanInsights is the same function as resultValidation.cleanInsights', () => {
		expect(cleanInsights).toBe(resultValidation.cleanInsights);
	});

	it('cleanUpdates is the same function as resultValidation.cleanUpdates', () => {
		expect(cleanUpdates).toBe(resultValidation.cleanUpdates);
	});

	it('extractObservedPaths is the same function as resultValidation.extractObservedPaths', () => {
		expect(extractObservedPaths).toBe(resultValidation.extractObservedPaths);
	});
});
