/**
 * Shared test helpers — signature builders + `fetch` mock factory.
 *
 * Mirrors the conftest helpers in the Python SDK so cross-SDK byte-stable
 * verification stays straightforward to reproduce.
 */

import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";

/**
 * Build a valid `Flock-Signature` header value from inputs. Mirrors
 * `app/services/finance/embed/webhook_signer.sign` byte-for-byte so the
 * verification suite cross-checks the platform-side signer's output.
 */
export function signatureHeader(
	secret: string,
	timestamp: number,
	body: Buffer | Uint8Array | string,
): string {
	const bodyBuf =
		typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
	const hmac = createHmac("sha256", secret);
	hmac.update(`${timestamp}.`, "utf8");
	hmac.update(bodyBuf);
	return `t=${timestamp},v1=${hmac.digest("hex")}`;
}

/**
 * Build a header with multiple `v1=` segments — used to test the
 * rotation grace window where the platform signs with two secrets and a
 * verifier MAY accept either.
 */
export function signatureHeaderMulti(
	secrets: string[],
	timestamp: number,
	body: Buffer | Uint8Array | string,
): string {
	const bodyBuf =
		typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
	const parts = [`t=${timestamp}`];
	for (const s of secrets) {
		const hmac = createHmac("sha256", s);
		hmac.update(`${timestamp}.`, "utf8");
		hmac.update(bodyBuf);
		parts.push(`v1=${hmac.digest("hex")}`);
	}
	return parts.join(",");
}

/** A queued `fetch` response for {@link mockFetch}. */
export interface QueuedResponse {
	status: number;
	body?: unknown;
	headers?: Record<string, string>;
	/** When set, the mock throws this error instead of returning a response. */
	throws?: Error;
}

/** Capture of every call made to a {@link mockFetch} instance. */
export interface FetchCall {
	url: string;
	method: string;
	headers: Record<string, string>;
	body: string | undefined;
}

/** Result of building a fake `fetch` for tests. */
export interface MockFetchResult {
	fetch: typeof globalThis.fetch;
	calls: FetchCall[];
	queue: QueuedResponse[];
}

/**
 * Build a fake `fetch` that returns queued responses in order. Each call
 * pops from the queue; if the queue is empty when called, the mock throws
 * a clear error so test failures point at the right spot.
 */
export function mockFetch(initial: QueuedResponse[] = []): MockFetchResult {
	const queue: QueuedResponse[] = [...initial];
	const calls: FetchCall[] = [];

	const fakeFetch: typeof globalThis.fetch = async (input, init) => {
		const url =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: input.url;
		const method = (init?.method ?? "GET").toUpperCase();
		const headersInit = init?.headers ?? {};
		const headers: Record<string, string> = {};
		// Normalize to lowercase keys — the WHATWG Headers API treats keys
		// as case-insensitive, and tests assert against the canonical
		// lowercase form.
		if (headersInit instanceof Headers) {
			headersInit.forEach((value, key) => {
				headers[key.toLowerCase()] = value;
			});
		} else if (Array.isArray(headersInit)) {
			for (const pair of headersInit) {
				if (pair.length >= 2) {
					const k = pair[0] as string;
					const v = pair[1] as string;
					headers[k.toLowerCase()] = v;
				}
			}
		} else {
			for (const [k, v] of Object.entries(
				headersInit as Record<string, string>,
			)) {
				headers[k.toLowerCase()] = v;
			}
		}
		const body =
			typeof init?.body === "string"
				? init.body
				: init?.body === undefined || init?.body === null
					? undefined
					: Buffer.from(init.body as ArrayBuffer).toString("utf8");
		calls.push({ url, method, headers, body });
		const next = queue.shift();
		if (!next) {
			throw new Error(
				`mockFetch: no queued response for ${method} ${url} (call #${calls.length})`,
			);
		}
		if (next.throws) throw next.throws;
		const responseBody =
			next.body === undefined ? "" : JSON.stringify(next.body);
		return new Response(responseBody, {
			status: next.status,
			headers: {
				"content-type": "application/json",
				...(next.headers ?? {}),
			},
		});
	};

	return { fetch: fakeFetch, calls, queue };
}
