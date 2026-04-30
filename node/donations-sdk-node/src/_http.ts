/**
 * Internal HTTP transport — typed errors, retry, and idempotency forwarding.
 *
 * The {@link HttpTransport} class wraps Node 18+'s native global `fetch`
 * and applies the SDK's cross-cutting policies on every request:
 *
 * - Adds the `Authorization: Bearer <api_key>` header.
 * - Adds a `User-Agent` header identifying the SDK + Node version so the
 *   platform can attribute traffic and warn customers running EOL
 *   versions.
 * - Forwards an optional `Idempotency-Key` header.
 * - Maps non-2xx responses to typed exceptions
 *   ({@link ApiError} and subclasses).
 * - Retries 5xx responses with exponential backoff + jitter; honors the
 *   `Retry-After` header on `429` (no auto-retry — back-pressure is a
 *   caller-controlled concern).
 *
 * The transport is internal — public callers always interact through
 * {@link Client} from `client.ts`.
 */

import { Buffer } from "node:buffer";
import {
	DEFAULT_BASE_URL,
	DEFAULT_MAX_RETRIES,
	DEFAULT_TIMEOUT_MS,
	SDK_VERSION,
} from "./_const.js";
import {
	ApiError,
	type ApiErrorInit,
	AuthError,
	BadGatewayError,
	ConflictError,
	ForbiddenError,
	GoneError,
	NotFoundError,
	RateLimitError,
	ServiceUnavailableError,
	ValidationError,
} from "./errors.js";

/** Status codes the transport will retry (idempotently). */
const RETRYABLE_STATUS_CODES = new Set([500, 502, 503, 504]);

/**
 * Logger interface matching the subset of `console` we use. Allows
 * callers to plug in pino / winston / a no-op logger without depending
 * on a particular logging library.
 */
export interface Logger {
	debug(message: string, ...args: unknown[]): void;
}

/**
 * The portion of WHATWG `fetch` we rely on. Typed loosely so callers
 * can inject a mock without bringing in `undici-types` if they don't
 * need to.
 */
export type FetchLike = typeof globalThis.fetch;

/** Options accepted by {@link HttpTransport}. */
export interface HttpTransportOptions {
	apiKey: string;
	baseUrl?: string;
	fetch?: FetchLike;
	maxRetries?: number;
	/** Per-request timeout in milliseconds. */
	timeoutMs?: number;
	logger?: Logger;
}

/** Per-request inputs to {@link HttpTransport.request}. */
export interface RequestOptions {
	method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	path: string;
	query?: Record<string, string | number | boolean | null | undefined>;
	body?: unknown;
	idempotencyKey?: string;
}

/** Build the SDK's `User-Agent` string. */
function buildUserAgent(): string {
	const nodeVersion = process.versions.node;
	return `@1st-flock/donations-embed-node/${SDK_VERSION} node/${nodeVersion}`;
}

/**
 * Drop `null` / `undefined` entries from the query bag before they get
 * serialized into the literal strings `"null"` / `"undefined"`.
 */
function buildQueryString(query: RequestOptions["query"]): string {
	if (!query) return "";
	const params = new URLSearchParams();
	for (const [k, v] of Object.entries(query)) {
		if (v === null || v === undefined) continue;
		params.append(k, String(v));
	}
	const s = params.toString();
	return s.length === 0 ? "" : `?${s}`;
}

/**
 * Parse a numeric `Retry-After` header into seconds. The HTTP spec also
 * permits an HTTP-date format; we accept seconds (as integer or float)
 * and silently return `null` for date-based values rather than
 * synthesizing a delay.
 */
function parseRetryAfter(value: string | null): number | null {
	if (value === null) return null;
	const n = Number.parseFloat(value.trim());
	return Number.isFinite(n) ? n : null;
}

/**
 * Sleep with jitter for `delayMs` milliseconds. Exposed via a function so
 * tests can spy on retry timing without `setTimeout` polluting the test
 * runtime.
 */
function sleep(delayMs: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, delayMs));
}

/**
 * Compute the next backoff delay in milliseconds using exponential
 * backoff with jitter. `attempt` is 1-indexed; the first retry waits
 * roughly 250-500ms, the second 500-1000ms, etc., capped at 20 seconds.
 */
function backoffDelayMs(attempt: number): number {
	const base = Math.min(20_000, 250 * 2 ** (attempt - 1));
	// Half-jitter — between 50% and 100% of the base delay.
	return base / 2 + Math.random() * (base / 2);
}

/** Internal HTTP transport. Not exported from the package surface. */
export class HttpTransport {
	private readonly apiKey: string;
	private readonly baseUrl: string;
	private readonly fetchFn: FetchLike;
	private readonly maxRetries: number;
	private readonly timeoutMs: number;
	private readonly logger: Logger;
	private readonly userAgent: string;

	constructor(opts: HttpTransportOptions) {
		this.apiKey = opts.apiKey;
		this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
		this.fetchFn = opts.fetch ?? globalThis.fetch;
		if (typeof this.fetchFn !== "function") {
			throw new Error(
				"global fetch is unavailable; pass `fetch` explicitly or run on Node 18+",
			);
		}
		this.maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
		this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
		this.logger = opts.logger ?? { debug: () => undefined };
		this.userAgent = buildUserAgent();
	}

	/**
	 * Send a request and return the parsed JSON response body.
	 *
	 * Returns `null` for `204 No Content`; throws a typed
	 * {@link ApiError} subclass on every non-2xx status code that
	 * survives the retry policy.
	 */
	async request<T>(opts: RequestOptions): Promise<T> {
		const url = `${this.baseUrl}${opts.path}${buildQueryString(opts.query)}`;
		const headers = this.buildHeaders(
			opts.idempotencyKey,
			opts.body !== undefined,
		);
		const bodyJson =
			opts.body !== undefined ? JSON.stringify(opts.body) : undefined;

		let lastResponse: Response | null = null;
		let attempt = 0;
		// The total budget is 1 initial attempt + maxRetries follow-ups.
		const totalAttempts = Math.max(1, this.maxRetries + 1);
		while (attempt < totalAttempts) {
			attempt += 1;
			try {
				const res = await this.sendOnce(url, opts.method, headers, bodyJson);
				lastResponse = res;
				if (RETRYABLE_STATUS_CODES.has(res.status)) {
					if (attempt < totalAttempts) {
						const delay = backoffDelayMs(attempt);
						this.logger.debug(
							`donations-embed: retrying ${opts.method} ${opts.path} after ${res.status} (attempt ${attempt})`,
						);
						await sleep(delay);
						continue;
					}
				}
				if (res.status >= 400) {
					throw await this.buildErrorFromResponse(res);
				}
				return (await this.parseResponseBody(res)) as T;
			} catch (err) {
				// `fetch` throws on network errors / aborts — those are
				// retryable. ApiError instances we threw ourselves above are
				// final and should propagate.
				if (err instanceof ApiError) throw err;
				if (attempt < totalAttempts) {
					const delay = backoffDelayMs(attempt);
					this.logger.debug(
						`donations-embed: retrying ${opts.method} ${opts.path} after transport error (attempt ${attempt}): ${(err as Error).message}`,
					);
					await sleep(delay);
					continue;
				}
				throw err;
			}
		}

		// Should never reach here — the loop always returns or throws — but
		// TypeScript's flow analysis can't see that.
		if (lastResponse !== null) {
			throw await this.buildErrorFromResponse(lastResponse);
		}
		throw new ApiError(0, "request did not produce a response");
	}

	private buildHeaders(
		idempotencyKey: string | undefined,
		hasBody: boolean,
	): Record<string, string> {
		const headers: Record<string, string> = {
			Authorization: `Bearer ${this.apiKey}`,
			"User-Agent": this.userAgent,
			Accept: "application/json",
		};
		if (hasBody) {
			headers["Content-Type"] = "application/json";
		}
		if (idempotencyKey !== undefined) {
			headers["Idempotency-Key"] = idempotencyKey;
		}
		return headers;
	}

	private async sendOnce(
		url: string,
		method: RequestOptions["method"],
		headers: Record<string, string>,
		body: string | undefined,
	): Promise<Response> {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), this.timeoutMs);
		try {
			return await this.fetchFn(url, {
				method,
				headers,
				body,
				signal: controller.signal,
			});
		} finally {
			clearTimeout(timer);
		}
	}

	private async parseResponseBody(res: Response): Promise<unknown> {
		if (res.status === 204) return null;
		const text = await res.text();
		if (text.length === 0) return null;
		try {
			return JSON.parse(text);
		} catch (err) {
			throw new ApiError(
				res.status,
				`response body did not parse as JSON: ${(err as Error).message}`,
				{ requestId: res.headers.get("x-request-id") },
			);
		}
	}

	/** Map a 4xx / 5xx response onto the right {@link ApiError} subclass. */
	private async buildErrorFromResponse(res: Response): Promise<ApiError> {
		const requestId = res.headers.get("x-request-id");
		const retryAfter = parseRetryAfter(res.headers.get("retry-after"));

		let code: string | null = null;
		let message = res.statusText || `HTTP ${res.status}`;
		let details: Record<string, unknown> | null = null;
		try {
			const text = await res.text();
			if (text.length > 0) {
				const payload = JSON.parse(text) as Record<string, unknown>;
				if (typeof payload === "object" && payload !== null) {
					if (typeof payload.code === "string") code = payload.code;
					if (typeof payload.message === "string") message = payload.message;
					const rawDetails = payload.details;
					if (
						typeof rawDetails === "object" &&
						rawDetails !== null &&
						!Array.isArray(rawDetails)
					) {
						details = rawDetails as Record<string, unknown>;
					}
				}
			}
		} catch {
			// Non-JSON error body — fall through with the statusText.
		}

		const init: ApiErrorInit = { code, details, requestId };
		const status = res.status;
		switch (status) {
			case 401:
				return new AuthError(status, message, init);
			case 403:
				return new ForbiddenError(status, message, init);
			case 404:
				return new NotFoundError(status, message, init);
			case 400:
			case 422:
				return new ValidationError(status, message, init);
			case 409:
				return new ConflictError(status, message, init);
			case 410:
				return new GoneError(status, message, init);
			case 429:
				return new RateLimitError(status, message, {
					...init,
					retryAfterSeconds: retryAfter,
				});
			case 502:
				return new BadGatewayError(status, message, init);
			case 503:
				return new ServiceUnavailableError(status, message, init);
			default:
				return new ApiError(status, message, init);
		}
	}
}

/**
 * Internal helper exposed for tests — convert anything that quacks like a
 * `Response` body into a `Buffer`. Currently unused outside tests but
 * kept here so the test surface doesn't reach into Node-only utilities.
 */
export function toBuffer(value: ArrayBuffer | Uint8Array | string): Buffer {
	if (typeof value === "string") return Buffer.from(value, "utf8");
	if (value instanceof Uint8Array) return Buffer.from(value);
	return Buffer.from(value);
}
