import { describe, it, expect, afterEach } from 'vitest';
import * as http from 'http';
import { nodeFetch } from '../../src/util/nodeFetch';

interface CapturedRequest {
	method: string;
	url: string;
	headers: Record<string, string>;
	rawHeaders: string[];
	body: string;
}

interface TestServer {
	url: string;
	captured: CapturedRequest[];
	close: () => Promise<void>;
}

// Spins up a real HTTP server on an ephemeral port so we can assert what
// nodeFetch actually put on the wire (method / headers / body), end-to-end.
function startServer(opts: { status?: number; body?: string; delayMs?: number } = {}): Promise<TestServer> {
	const captured: CapturedRequest[] = [];
	const server = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on('data', (c: Buffer) => chunks.push(c));
		req.on('end', () => {
			const headers: Record<string, string> = {};
			for (const [k, v] of Object.entries(req.headers)) {
				if (typeof v === 'string') headers[k] = v;
				else if (Array.isArray(v)) headers[k] = v.join(', ');
			}
			captured.push({
				method: req.method ?? 'GET',
				url: req.url ?? '/',
				headers,
				rawHeaders: req.rawHeaders,
				body: Buffer.concat(chunks).toString('utf8'),
			});
			const respond = () => {
				res.writeHead(opts.status ?? 200, { 'content-type': 'text/plain' });
				res.end(opts.body ?? 'ok');
			};
			if (opts.delayMs) setTimeout(respond, opts.delayMs);
			else respond();
		});
	});
	return new Promise<TestServer>((resolve, reject) => {
		server.on('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const addr = server.address();
			if (!addr || typeof addr === 'string') {
				reject(new Error('failed to listen'));
				return;
			}
			resolve({
				url: `http://127.0.0.1:${addr.port}/path`,
				captured,
				close: () =>
					new Promise<void>((done) => {
					server.close(() => done());
					}),
			});
		});
	});
}

const servers: TestServer[] = [];
afterEach(async () => {
	while (servers.length) {
		const s = servers.pop();
		if (s) await s.close();
	}
});

async function expectAbortError(p: Promise<Response>): Promise<void> {
	let caught: unknown;
	try {
		await p;
	} catch (err) {
		caught = err;
	}
	expect((caught as Error | undefined)?.name).toBe('AbortError');
}

// Like startServer, but writes `firstChunk` then intentionally never calls
// res.end(), leaving the body open so a test can abort or cancel mid-stream.
function startHangingBodyServer(firstChunk = 'partial'): Promise<TestServer> {
	const captured: CapturedRequest[] = [];
	const server = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on('data', (c: Buffer) => chunks.push(c));
		req.on('end', () => {
			captured.push({
				method: req.method ?? 'GET',
				url: req.url ?? '/',
				headers: {},
				rawHeaders: req.rawHeaders,
				body: Buffer.concat(chunks).toString('utf8'),
			});
			res.writeHead(200, { 'content-type': 'text/plain' });
			res.write(firstChunk);
			// Deliberately do not res.end(): the body stays open for the test.
		});
	});
	const forceCloseAll = (
		server as unknown as { closeAllConnections?: () => void }
	).closeAllConnections;
	return new Promise<TestServer>((resolve, reject) => {
		server.on('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const addr = server.address();
			if (!addr || typeof addr === 'string') {
				reject(new Error('failed to listen'));
				return;
			}
			resolve({
				url: `http://127.0.0.1:${addr.port}/path`,
				captured,
				close: () =>
					new Promise<void>((done) => {
						forceCloseAll?.call(server);
						server.close(() => done());
					}),
			});
		});
	});
}

// Records add/remove of the signal's 'abort' listener so tests can assert that
// the nodeFetch lifecycle cleans its listener up on every terminal path. Shadows
// the inherited EventTarget methods with own properties that delegate to the
// originals, so behaviour is unchanged — only observed.
function trackAbortListeners(signal: AbortSignal): {
	adds: () => number;
	removes: () => number;
} {
	const events: Array<'add' | 'remove'> = [];
	const origAdd = signal.addEventListener.bind(signal);
	const origRemove = signal.removeEventListener.bind(signal);
	const spied = signal as unknown as {
		addEventListener: (type: string, listener: unknown, options?: unknown) => void;
		removeEventListener: (type: string, listener: unknown, options?: unknown) => void;
	};
	spied.addEventListener = (type, listener, options) => {
		if (type === 'abort') events.push('add');
		origAdd(type, listener as EventListener, options as boolean | AddEventListenerOptions);
	};
	spied.removeEventListener = (type, listener, options) => {
		if (type === 'abort') events.push('remove');
		origRemove(type, listener as EventListener, options as boolean | EventListenerOptions);
	};
	return {
		adds: () => events.filter((e) => e === 'add').length,
		removes: () => events.filter((e) => e === 'remove').length,
	};
}

// Wait one macrotask tick so the fetch's request setup microtask (which
// registers the abort listener and sends the request) has run before we abort —
// exercising the abort-listener path rather than the already-aborted fast path.
const nextTick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('nodeFetch — Request semantics', () => {
	it('propagates Request method, headers, and body when init is absent', async () => {
		const s = await startServer({ body: 'resp' });
		servers.push(s);

		const req = new Request(s.url, {
			method: 'POST',
			headers: { 'x-insights': 'abc', 'content-type': 'application/json' },
			body: JSON.stringify({ hello: 'world' }),
		});
		const res = await nodeFetch(req);

		expect(res.status).toBe(200);
		expect(await res.text()).toBe('resp');

		const cap = s.captured[0]!;
		expect(cap.method).toBe('POST');
		expect(cap.headers['x-insights']).toBe('abc');
		expect(cap.headers['content-type']).toBe('application/json');
		expect(cap.body).toBe(JSON.stringify({ hello: 'world' }));
	});

	it('lets explicit RequestInit override Request method/headers/body while keeping Request-only headers', async () => {
		const s = await startServer();
		servers.push(s);

		const req = new Request(s.url, {
			method: 'POST',
			headers: {
				'x-shared': 'from-request',
				'x-req-only': 'keep',
			},
			body: 'req-body',
		});
		const res = await nodeFetch(req, {
			method: 'PUT',
			headers: { 'x-shared': 'from-init', 'x-init-only': 'added' },
			body: 'init-body',
		});
		await res.text();

		const cap = s.captured[0]!;
		expect(cap.method).toBe('PUT');
		expect(cap.body).toBe('init-body');
		// init wins for a header present in both sources
		expect(cap.headers['x-shared']).toBe('from-init');
		// request-only header is still sent
		expect(cap.headers['x-req-only']).toBe('keep');
		// init-only header is added
		expect(cap.headers['x-init-only']).toBe('added');
	});

	it('lets explicit null body clear the Request body', async () => {
		const s = await startServer();
		servers.push(s);

		const req = new Request(s.url, { method: 'POST', body: 'request-body' });
		const res = await nodeFetch(req, { body: null });
		await res.text();

		expect(s.captured[0]!.body).toBe('');
	});

	it('dedupes headers that differ only by casing when merging Request and init', async () => {
		const s = await startServer();
		servers.push(s);

		const req = new Request(s.url, {
			method: 'POST',
			headers: { 'X-Shared': 'from-request' },
			body: 'b',
		});
		const res = await nodeFetch(req, { headers: { 'x-shared': 'from-init' } });
		await res.text();

		const cap = s.captured[0]!;
		// init value wins
		expect(cap.headers['x-shared']).toBe('from-init');
		// Exactly one x-shared header reaches the wire (no casing-based duplicate).
		// rawHeaders is [name, value, name, value, ...].
		const wireCount = cap.rawHeaders.reduce(
			(n, entry, i) => (i % 2 === 0 && entry.toLowerCase() === 'x-shared' ? n + 1 : n),
			0,
		);
		expect(wireCount).toBe(1);
	});

	it('applies default User-Agent and Accept when neither Request nor init sets them', async () => {
		const s = await startServer();
		servers.push(s);

		const res = await nodeFetch(new Request(s.url, { method: 'GET' }));
		await res.text();

		const cap = s.captured[0]!;
		expect(cap.headers['user-agent']).toBe('obsidian-insights/0.1');
		expect(cap.headers['accept']).toBe('*/*');
	});

	it('strips browser privacy headers carried on a Request', async () => {
		const s = await startServer();
		servers.push(s);

		const res = await nodeFetch(
			new Request(s.url, {
				headers: {
					referer: 'http://leak/',
					origin: 'http://leak',
					'sec-fetch-site': 'cross-site',
					'x-keep': '1',
				},
			}),
		);
		await res.text();

		const cap = s.captured[0]!;
		expect(cap.headers).not.toHaveProperty('referer');
		expect(cap.headers).not.toHaveProperty('origin');
		expect(cap.headers).not.toHaveProperty('sec-fetch-site');
		expect(cap.headers['x-keep']).toBe('1');
	});

	it('preserves string-input behavior: method, headers, body, defaults, and stripping', async () => {
		const s = await startServer();
		servers.push(s);

		const res = await nodeFetch(s.url, {
			method: 'POST',
			headers: { 'x-custom': 'val', referer: 'http://leak/' },
			body: 'payload',
		});
		await res.text();

		const cap = s.captured[0]!;
		expect(cap.method).toBe('POST');
		expect(cap.headers['x-custom']).toBe('val');
		expect(cap.headers['user-agent']).toBe('obsidian-insights/0.1');
		expect(cap.headers['accept']).toBe('*/*');
		expect(cap.headers).not.toHaveProperty('referer');
		expect(cap.body).toBe('payload');
	});

	it('streams the response body', async () => {
		const s = await startServer({ body: 'chunk1-chunk2-chunk3' });
		servers.push(s);

		const res = await nodeFetch(s.url);
		const reader = res.body!.getReader();
		const dec = new TextDecoder();
		let text = '';
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			text += dec.decode(value, { stream: true });
		}
		text += dec.decode();
		expect(text).toBe('chunk1-chunk2-chunk3');
		expect(res.status).toBe(200);
	});

	it('rejects with AbortError when init.signal is already aborted', async () => {
		const s = await startServer({ delayMs: 50 });
		servers.push(s);

		const ac = new AbortController();
		ac.abort();
		await expectAbortError(nodeFetch(s.url, { signal: ac.signal }));
	});

	it('rejects with AbortError when init.signal aborts mid-flight', async () => {
		const s = await startServer({ delayMs: 300 });
		servers.push(s);

		const ac = new AbortController();
		const p = nodeFetch(s.url, { signal: ac.signal });
		ac.abort();
		await expectAbortError(p);
	});

	it('honors Request.signal as the effective abort signal when init has none', async () => {
		const s = await startServer({ delayMs: 300 });
		servers.push(s);

		const ac = new AbortController();
		const req = new Request(s.url, { signal: ac.signal });
		const p = nodeFetch(req);
		ac.abort();
		await expectAbortError(p);
	});

	it('lets explicit null signal clear the Request signal', async () => {
		const s = await startServer({ delayMs: 50, body: 'completed' });
		servers.push(s);

		const ac = new AbortController();
		const req = new Request(s.url, { signal: ac.signal });
		const p = nodeFetch(req, { signal: null });
		ac.abort();

		const res = await p;
		expect(await res.text()).toBe('completed');
	});
});

describe('nodeFetch — abort lifecycle', () => {
	it('cleans the abort listener after a pre-response abort', async () => {
		const s = await startServer({ delayMs: 300 });
		servers.push(s);

		const ac = new AbortController();
		const spy = trackAbortListeners(ac.signal);
		const p = nodeFetch(s.url, { signal: ac.signal });
		// Let the request start (listener registers, request goes out) before
		// aborting, so we exercise the listener path rather than the already-
		// aborted fast path.
		await nextTick();
		ac.abort();
		await expectAbortError(p);

		expect(spy.adds()).toBe(1);
		expect(spy.removes()).toBe(1);
	});

	it('surfaces an AbortError to body readers when aborted after headers', async () => {
		const s = await startHangingBodyServer('partial');
		servers.push(s);

		const ac = new AbortController();
		const spy = trackAbortListeners(ac.signal);
		const res = await nodeFetch(s.url, { signal: ac.signal });
		expect(res.status).toBe(200);

		const reader = res.body!.getReader();
		// Drain the first chunk to prove we are past the headers, in the body.
		const first = await reader.read();
		expect(first.done).toBe(false);

		ac.abort();

		let caught: unknown;
		try {
			await reader.read();
		} catch (err) {
			caught = err;
		}
		expect((caught as Error | undefined)?.name).toBe('AbortError');

		// The listener survives past headers and is removed once the abort tears
		// the stream down.
		expect(spy.adds()).toBe(1);
		expect(spy.removes()).toBe(1);
	});

	it('cleans the abort listener after the body completes normally', async () => {
		const s = await startServer({ body: 'hello' });
		servers.push(s);

		const ac = new AbortController();
		const spy = trackAbortListeners(ac.signal);
		const res = await nodeFetch(s.url, { signal: ac.signal });
		expect(await res.text()).toBe('hello');

		expect(spy.adds()).toBe(1);
		expect(spy.removes()).toBe(1);
		// Aborting after completion is inert: the listener is already gone, so it
		// never fires and never needs removing again.
		ac.abort();
		expect(spy.removes()).toBe(1);
	});

	it('cleans the abort listener when the body stream is cancelled', async () => {
		const s = await startHangingBodyServer('partial');
		servers.push(s);

		const ac = new AbortController();
		const spy = trackAbortListeners(ac.signal);
		const res = await nodeFetch(s.url, { signal: ac.signal });
		const reader = res.body!.getReader();
		expect((await reader.read()).done).toBe(false);

		await reader.cancel();

		expect(spy.adds()).toBe(1);
		expect(spy.removes()).toBe(1);
	});
});

describe('nodeFetch — request-body buffering abort', () => {
	it('rejects with AbortError and cancels a ReadableStream body aborted while buffering', async () => {
		const s = await startServer();
		servers.push(s);

		const ac = new AbortController();
		const spy = trackAbortListeners(ac.signal);

		let cancelled = false;
		// A request body that never produces a chunk and never closes, so buffering
		// is blocked on the first read() exactly when we abort below — the HTTP
		// request must never be created.
		const body = new ReadableStream<Uint8Array>({
			cancel() {
				cancelled = true;
			},
		});

		const p = nodeFetch(s.url, { method: 'POST', signal: ac.signal, body });
		// nodeFetch acquires the reader and registers the buffering abort listener
		// synchronously before the first read; wait one tick so we are safely inside
		// the buffering await, then abort.
		await nextTick();
		ac.abort();

		await expectAbortError(p);

		// Aborted while still buffering the body: no request reached the server.
		expect(s.captured.length).toBe(0);
		// The body reader was cancelled as cleanup so its source stopped producing.
		expect(cancelled).toBe(true);
		// The buffering abort listener was registered and removed on the terminal path.
		expect(spy.adds()).toBe(1);
		expect(spy.removes()).toBe(1);
	});

	it('rejects with AbortError when a ReadableStream body is aborted after partial buffering', async () => {
		const s = await startServer();
		servers.push(s);

		const ac = new AbortController();
		const spy = trackAbortListeners(ac.signal);

		let cancelled = false;
		// Produces one chunk immediately, then never closes: buffering consumes the
		// first chunk and blocks on the second read, which is the read we abort.
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new Uint8Array([1, 2, 3]));
			},
			cancel() {
				cancelled = true;
			},
		});

		const p = nodeFetch(s.url, { method: 'POST', signal: ac.signal, body });
		await nextTick();
		ac.abort();

		await expectAbortError(p);

		// Aborted mid-buffering: no request reached the server.
		expect(s.captured.length).toBe(0);
		expect(cancelled).toBe(true);
		expect(spy.adds()).toBe(1);
		expect(spy.removes()).toBe(1);
	});
});
