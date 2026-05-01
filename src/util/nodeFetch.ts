import * as http from 'http';
import * as https from 'https';

const STRIP_REQ_HEADERS = new Set([
	'origin',
	'referer',
	'sec-fetch-site',
	'sec-fetch-mode',
	'sec-fetch-dest',
	'sec-fetch-user',
	'sec-ch-ua',
	'sec-ch-ua-mobile',
	'sec-ch-ua-platform',
]);

const DEFAULT_USER_AGENT = 'obsidian-insights/0.1';

function collectHeaders(init: RequestInit | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	if (!init?.headers) return out;
	const h = init.headers;
	const visit = (key: string, value: string) => {
		const lower = key.toLowerCase();
		if (STRIP_REQ_HEADERS.has(lower)) return;
		out[key] = value;
	};
	if (typeof Headers !== 'undefined' && h instanceof Headers) {
		h.forEach((value, key) => visit(key, value));
	} else if (Array.isArray(h)) {
		for (const [k, v] of h) visit(k, String(v));
	} else {
		for (const [k, v] of Object.entries(h as Record<string, string>)) visit(k, String(v));
	}
	return out;
}

async function bodyToBuffer(body: BodyInit | null | undefined): Promise<Buffer | null> {
	if (body == null) return null;
	if (typeof body === 'string') return Buffer.from(body);
	if (body instanceof ArrayBuffer) return Buffer.from(body);
	if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
	if (typeof Blob !== 'undefined' && body instanceof Blob) {
		return Buffer.from(await body.arrayBuffer());
	}
	if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) {
		const reader = (body as ReadableStream<Uint8Array>).getReader();
		const chunks: Uint8Array[] = [];
		for (;;) {
			const result = await reader.read();
			if (result.done) break;
			if (result.value) chunks.push(result.value);
		}
		return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
	}
	return Buffer.from(JSON.stringify(body));
}

function scrubAuthForLog(headers: Record<string, string>): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(headers)) {
		const lower = k.toLowerCase();
		if (lower === 'authorization' || lower === 'x-api-key' || lower === 'api-key') {
			out[k] = v.length > 8 ? v.slice(0, 8) + '…' : '***';
		} else {
			out[k] = v;
		}
	}
	return out;
}

export const nodeFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = (input, init) => {
	const urlString =
		typeof input === 'string'
			? input
			: input instanceof URL
				? input.href
				: input.url;
	const url = new URL(urlString);
	const lib = url.protocol === 'http:' ? http : https;

	const headers = collectHeaders(init);
	if (!Object.keys(headers).some((k) => k.toLowerCase() === 'user-agent')) {
		headers['user-agent'] = DEFAULT_USER_AGENT;
	}
	if (!Object.keys(headers).some((k) => k.toLowerCase() === 'accept')) {
		headers['accept'] = '*/*';
	}

	return new Promise<Response>((resolve, reject) => {
		void bodyToBuffer(init?.body ?? null).then((bodyBuf) => {
			if (bodyBuf && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) {
				headers['content-length'] = String(bodyBuf.byteLength);
			}

			const method = init?.method ?? 'GET';
			console.debug('[insights:fetch] →', method, url.href, {
				headers: scrubAuthForLog(headers),
				bodyBytes: bodyBuf?.byteLength ?? 0,
			});

			const req = lib.request(
				{
					method,
					protocol: url.protocol,
					hostname: url.hostname,
					port: url.port || (url.protocol === 'http:' ? 80 : 443),
					path: url.pathname + url.search,
					headers,
				},
				(res) => {
					const responseHeaders = new Headers();
					for (const [k, v] of Object.entries(res.headers)) {
						if (Array.isArray(v)) responseHeaders.set(k, v.join(', '));
						else if (typeof v === 'string') responseHeaders.set(k, v);
					}

					console.debug(
						'[insights:fetch] ← status',
						res.statusCode,
						res.statusMessage,
						'content-type:',
						res.headers['content-type'],
					);

					const debugChunks: string[] = [];
					let debugBytes = 0;

					const stream = new ReadableStream<Uint8Array>({
						start(controller) {
							res.on('data', (chunk: Buffer) => {
								if (debugBytes < 4096) {
									debugChunks.push(chunk.toString('utf8'));
									debugBytes += chunk.byteLength;
								}
								controller.enqueue(
									new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
								);
							});
							res.on('end', () => {
								const preview = debugChunks.join('').slice(0, 1500);
								console.debug('[insights:fetch] ← body preview (first 1.5KB):\n' + preview);
								controller.close();
							});
							res.on('error', (err) => {
								console.error('[insights:fetch] ← stream error:', err);
								controller.error(err);
							});
						},
						cancel() {
							res.destroy();
						},
					});

					resolve(
						new Response(stream, {
							status: res.statusCode ?? 200,
							statusText: res.statusMessage ?? '',
							headers: responseHeaders,
						}),
					);
				},
			);

			req.on('error', (err) => reject(err));

			const signal = init?.signal;
			if (signal) {
				if (signal.aborted) {
					req.destroy(new Error('aborted'));
					reject(new DOMException('Aborted', 'AbortError'));
					return;
				}
				signal.addEventListener('abort', () => {
					req.destroy(new Error('aborted'));
				});
			}

			if (bodyBuf) req.end(bodyBuf);
			else req.end();
		}).catch(reject);
	});
};
