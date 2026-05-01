export interface Debounced<Args extends unknown[]> {
	(...args: Args): void;
	cancel(): void;
	flush(): void;
}

export function debounce<Args extends unknown[]>(
	fn: (...args: Args) => void,
	waitMs: number,
): Debounced<Args> {
	let timer: ReturnType<typeof setTimeout> | null = null;
	let lastArgs: Args | null = null;

	const debounced = ((...args: Args) => {
		lastArgs = args;
		if (timer !== null) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = null;
			if (lastArgs) {
				const a = lastArgs;
				lastArgs = null;
				fn(...a);
			}
		}, waitMs);
	}) as Debounced<Args>;

	debounced.cancel = () => {
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
		lastArgs = null;
	};

	debounced.flush = () => {
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
		if (lastArgs) {
			const a = lastArgs;
			lastArgs = null;
			fn(...a);
		}
	};

	return debounced;
}
