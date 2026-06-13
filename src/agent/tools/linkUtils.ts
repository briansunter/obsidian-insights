export function stripSubpath(link: string): string {
	const hash = link.indexOf('#');
	const pipe = link.indexOf('|');
	let end = link.length;
	if (hash >= 0) end = Math.min(end, hash);
	if (pipe >= 0) end = Math.min(end, pipe);
	return link.slice(0, end);
}
