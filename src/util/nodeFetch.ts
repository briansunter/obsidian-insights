import * as http from 'node:http';
import * as https from 'node:https';
import { createAbortError } from './abort';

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

function collectHeaders(source: HeadersInit | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	if (!source) return out;
	const visit = (key: string, value: string) => {
		const lower = key.toLowerCase();
		if (STRIP_REQ_HEADERS.has(lower)) return;
		// Normalize to lowercase so merging two sources (Request + init) can't
		// produce duplicate headers that differ only by casing.
		out[lower] = value;
	};
	if (typeof Headers !== 'undefined' && source instanceof Headers) {
		source.forEach((value, key) => visit(key, value));
	} else if (Array.isArray(source)) {
		for (const [k, v] of source) visit(k, String(v));
	} else {
		for (const [k, v] of Object.entries(source as Record<string, string>)) visit(k, String(v));
	}
	return out;
}

async function bodyToBytes(
	body: BodyInit | null | undefined,
	signal?: AbortSignal,
): Promise<Uint8Array | null> {
	if (body == null) return null;
	if (typeof body === 'string') return new TextEncoder().encode(body);
	if (body instanceof ArrayBuffer) return new Uint8Array(body);
	if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
	if (typeof Blob !== 'undefined' && body instanceof Blob) {
		return new Uint8Array(await body.arrayBuffer());
	}
	if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) {
		const reader = (body as ReadableStream<Uint8Array>).getReader();
		// Buffering is cancellation-aware: if the effective signal aborts while we
		// drain the request body, cancel the reader so its underlying source stops
		// producing and reject with AbortError before nodeFetch creates the HTTP
		// request. The listener is removed on every terminal path in `finally`.
		const sig = signal;
		let rejectOnAbort: ((err: Error) => void) | null = null;
		const aborted = new Promise<never>((_, reject) => {
			rejectOnAbort = reject;
		});
		const onAbort = (): void => {
			// Cancel the reader to stop the source; swallow its returned promise so a
			// rejecting source cancel can never surface as an unhandled rejection
			// once we have already decided to abort.
			void reader.cancel().then(
				() => {},
				() => {},
			);
			if (sig) rejectOnAbort?.(createAbortError(sig));
		};
		if (sig) sig.addEventListener('abort', onAbort);
		const chunks: Uint8Array[] = [];
		try {
			for (;;) {
				// Race each read against the abort. Promise.race attaches its own
				// handlers to the read promise, so a read that settles after abort
				// (the reader was cancelled) is never an unhandled rejection.
				const result = await Promise.race([reader.read(), aborted]);
				if (result.done) break;
				if (result.value) chunks.push(result.value);
			}
			const joined = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0));
			let offset = 0;
			for (const chunk of chunks) {
				joined.set(chunk, offset);
				offset += chunk.byteLength;
			}
			return joined;
		} finally {
			if (sig) sig.removeEventListener('abort', onAbort);
		}
	}
	return new TextEncoder().encode(JSON.stringify(body));
}

export const nodeFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = (input, init) => {
	// When input is a Request, its method/headers/body/signal form the base and
	// explicit RequestInit values override them (standard fetch semantics).
	const inputRequest =
		typeof input !== 'string' && !(input instanceof URL) ? input : null;

	const urlString =
		typeof input === 'string'
			? input
			: input instanceof URL
				? input.href
				: input.url;
	const url = new URL(urlString);
	const lib = url.protocol === 'http:' ? http : https;

	// Request headers are the base; init headers override (spread order: later wins).
	const headers: Record<string, string> = {
		...collectHeaders(inputRequest?.headers),
		...collectHeaders(init?.headers),
	};
	if (!Object.keys(headers).some((k) => k.toLowerCase() === 'user-agent')) {
		headers['user-agent'] = DEFAULT_USER_AGENT;
	}
	if (!Object.keys(headers).some((k) => k.toLowerCase() === 'accept')) {
		headers['accept'] = '*/*';
	}

	const method = init?.method ?? inputRequest?.method ?? 'GET';
	const hasInitBody = init !== undefined && Object.prototype.hasOwnProperty.call(init, 'body');
	const bodySource: BodyInit | null = hasInitBody ? (init?.body ?? null) : (inputRequest?.body ?? null);
	const hasInitSignal = init !== undefined && Object.prototype.hasOwnProperty.call(init, 'signal');
	const signal = hasInitSignal ? (init?.signal ?? undefined) : inputRequest?.signal;

	return new Promise<Response>((resolve, reject) => {
		// Already aborted before buffering: reject with the standard AbortError so
		// we never buffer the body and never create the HTTP request.
		if (signal?.aborted) {
			reject(createAbortError(signal));
			return;
		}
		void bodyToBytes(bodySource, signal).then((bodyBuf) => {
			if (bodyBuf && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) {
				headers['content-length'] = String(bodyBuf.byteLength);
			}

			// The body is now fully buffered. A non-interruptible async body (e.g.
			// a Blob) cannot be cancelled mid-read, so re-check the signal after the
			// await and reject before creating the request if it aborted during
			// buffering. (Interruptible ReadableStream bodies already rejected
			// inside bodyToBytes and never reach here.)
			if (signal?.aborted) {
				reject(createAbortError(signal));
				return;
			}

			// Cancellation lifecycle. A single abort listener spans both phases of
			// the request: before the response headers arrive (abort rejects the
			// fetch promise and destroys the outgoing request) and after they arrive
			// (abort tears down the body stream and surfaces an AbortError to body
			// readers). It is removed on every terminal path — request error, body
			// end, body error, body cancellation, and the abort itself — so it can
			// never leak past the request it guards.
			let res: http.IncomingMessage | null = null;
			let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
			let cleaned = false;

			const cleanup = (): void => {
				if (cleaned) return;
				cleaned = true;
				if (signal) signal.removeEventListener('abort', onAbort);
			};

			const onAbort = (): void => {
				// Unreachable when no signal is present — the listener is registered
				// only inside the `if (signal)` branch below.
				if (!signal) return;
				const err = createAbortError(signal);
				if (streamController) {
					// Headers already arrived and the fetch promise resolved. A late
					// abort must destroy the incoming response and reject any pending
					// body read with an AbortError rather than the socket error that
					// destroy() would otherwise surface.
					res?.destroy();
					streamController.error(err);
				} else {
					// Still waiting on headers: reject the fetch promise and destroy the
					// outgoing request so its socket is released immediately.
					req.destroy();
					reject(err);
				}
				cleanup();
			};

			const req = lib.request(
				{
					method,
					protocol: url.protocol,
					hostname: url.hostname,
					port: url.port || (url.protocol === 'http:' ? 80 : 443),
					path: url.pathname + url.search,
					headers,
				},
				(incoming) => {
					res = incoming;
					const responseHeaders = new Headers();
					for (const [k, v] of Object.entries(incoming.headers)) {
						if (Array.isArray(v)) responseHeaders.set(k, v.join(', '));
						else if (typeof v === 'string') responseHeaders.set(k, v);
					}

					const stream = new ReadableStream<Uint8Array>({
						start(controller) {
							streamController = controller;
							incoming.on('data', (chunk: Uint8Array) => {
								controller.enqueue(
									new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
								);
							});
							incoming.on('end', () => {
								controller.close();
								cleanup();
							});
							incoming.on('error', (err) => {
								console.error('[insights:fetch] ← stream error:', err);
								controller.error(err);
								cleanup();
							});
						},
						cancel() {
							incoming.destroy();
							cleanup();
						},
					});

					resolve(
						new Response(stream, {
							status: incoming.statusCode ?? 200,
							statusText: incoming.statusMessage ?? '',
							headers: responseHeaders,
						}),
					);
				},
			);

			req.on('error', (err) => {
				// Swallow the destroy error when an abort already rejected the promise.
				if ((err as NodeJS.ErrnoException).code === 'ERR_STREAM_DESTROYED') return;
				cleanup();
				reject(err instanceof Error ? err : new Error(String(err)));
			});

			if (signal) {
				if (signal.aborted) {
					req.destroy();
					reject(createAbortError(signal));
					return;
				}
				signal.addEventListener('abort', onAbort);
			}

			if (bodyBuf) req.end(bodyBuf);
			else req.end();
		}).catch(reject);
	});
};
