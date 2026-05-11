import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { debounce } from '../../src/util/debounce';

describe('debounce', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('does not call the function immediately', () => {
		const fn = vi.fn();
		const debounced = debounce(fn, 100);
		debounced('x');
		expect(fn).not.toHaveBeenCalled();
	});

	it('calls the function after the wait period', () => {
		const fn = vi.fn();
		const debounced = debounce(fn, 100);
		debounced('x');
		vi.advanceTimersByTime(100);
		expect(fn).toHaveBeenCalledOnce();
		expect(fn).toHaveBeenCalledWith('x');
	});

	it('only calls once for multiple rapid calls', () => {
		const fn = vi.fn();
		const debounced = debounce(fn, 100);
		debounced('a');
		debounced('b');
		debounced('c');
		vi.advanceTimersByTime(100);
		expect(fn).toHaveBeenCalledOnce();
		expect(fn).toHaveBeenCalledWith('c');
	});

	it('resets timer on subsequent calls', () => {
		const fn = vi.fn();
		const debounced = debounce(fn, 100);
		debounced('a');
		vi.advanceTimersByTime(50);
		debounced('b');
		vi.advanceTimersByTime(50);
		expect(fn).not.toHaveBeenCalled();
		vi.advanceTimersByTime(50);
		expect(fn).toHaveBeenCalledOnce();
		expect(fn).toHaveBeenCalledWith('b');
	});

	describe('cancel', () => {
		it('prevents the pending call from firing', () => {
			const fn = vi.fn();
			const debounced = debounce(fn, 100);
			debounced('x');
			debounced.cancel();
			vi.advanceTimersByTime(200);
			expect(fn).not.toHaveBeenCalled();
		});

		it('is safe to call when no call is pending', () => {
			const fn = vi.fn();
			const debounced = debounce(fn, 100);
			expect(() => debounced.cancel()).not.toThrow();
		});

		it('can be called multiple times safely', () => {
			const fn = vi.fn();
			const debounced = debounce(fn, 100);
			debounced('x');
			debounced.cancel();
			debounced.cancel();
			expect(fn).not.toHaveBeenCalled();
		});
	});

	describe('flush', () => {
		it('executes pending call immediately', () => {
			const fn = vi.fn();
			const debounced = debounce(fn, 100);
			debounced('x');
			debounced.flush();
			expect(fn).toHaveBeenCalledOnce();
			expect(fn).toHaveBeenCalledWith('x');
		});

		it('cancels the pending timer', () => {
			const fn = vi.fn();
			const debounced = debounce(fn, 100);
			debounced('x');
			debounced.flush();
			vi.advanceTimersByTime(200);
			expect(fn).toHaveBeenCalledOnce();
		});

		it('is safe to call when no call is pending', () => {
			const fn = vi.fn();
			const debounced = debounce(fn, 100);
			expect(() => debounced.flush()).not.toThrow();
			expect(fn).not.toHaveBeenCalled();
		});

		it('executes the last args when multiple calls were made', () => {
			const fn = vi.fn();
			const debounced = debounce(fn, 100);
			debounced('a');
			debounced('b');
			debounced('c');
			debounced.flush();
			expect(fn).toHaveBeenCalledWith('c');
		});

		it('does nothing after cancel', () => {
			const fn = vi.fn();
			const debounced = debounce(fn, 100);
			debounced('x');
			debounced.cancel();
			debounced.flush();
			expect(fn).not.toHaveBeenCalled();
		});
	});

	it('supports multiple independent instances', () => {
		const fn1 = vi.fn();
		const fn2 = vi.fn();
		const d1 = debounce(fn1, 100);
		const d2 = debounce(fn2, 200);
		d1('a');
		d2('b');
		vi.advanceTimersByTime(100);
		expect(fn1).toHaveBeenCalledWith('a');
		expect(fn2).not.toHaveBeenCalled();
		vi.advanceTimersByTime(100);
		expect(fn2).toHaveBeenCalledWith('b');
	});

	it('supports multiple arguments', () => {
		const fn = vi.fn();
		const debounced = debounce(fn, 100);
		debounced('x', 'y', 'z');
		vi.advanceTimersByTime(100);
		expect(fn).toHaveBeenCalledWith('x', 'y', 'z');
	});
});
