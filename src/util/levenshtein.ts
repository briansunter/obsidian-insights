export function levenshtein(a: string, b: string): number {
	if (a === b) return 0;
	if (a.length === 0) return b.length;
	if (b.length === 0) return a.length;

	const m = a.length;
	const n = b.length;
	let prev = new Array<number>(n + 1);
	let curr = new Array<number>(n + 1);

	for (let j = 0; j <= n; j++) prev[j] = j;

	for (let i = 1; i <= m; i++) {
		curr[0] = i;
		for (let j = 1; j <= n; j++) {
			const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
			const ins = (curr[j - 1] ?? 0) + 1;
			const del = (prev[j] ?? 0) + 1;
			const sub = (prev[j - 1] ?? 0) + cost;
			curr[j] = Math.min(ins, del, sub);
		}
		[prev, curr] = [curr, prev];
	}
	return prev[n] ?? 0;
}

export function driftScore(original: string, current: string): number {
	if (original === current) return 0;
	const max = Math.max(original.length, current.length);
	if (max === 0) return 0;
	return levenshtein(original, current) / max;
}
