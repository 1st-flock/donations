/**
 * Typed error hierarchy raised by the SDK.
 *
 * The base type is {@link ApiError}. All transport-level failures (4xx /
 * 5xx) surface as concrete subclasses so caller code can branch on type
 * rather than parsing status codes directly. Webhook verification has its
 * own dedicated exceptions ({@link WebhookSignatureError},
 * {@link WebhookTimestampError}) so middleware can return a single
 * `401 Unauthorized` without leaking which check failed.
 *
 * Every exception captures the raw error code + message returned by the
 * service when one is available, so callers can pivot on
 * `error.code === "invalid_cursor"` without re-deserializing the body.
 */

/** Base class for every exception raised by this SDK. */
export class DonationsEmbedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "DonationsEmbedError";
		// Restore the prototype chain after the super call so `instanceof`
		// works across module / bundle boundaries on older Node versions.
		Object.setPrototypeOf(this, new.target.prototype);
	}
}

/** Optional structured init bag accepted by every {@link ApiError} subclass. */
export interface ApiErrorInit {
	/** Stable, machine-readable error identifier (e.g. `"invalid_cursor"`). */
	code?: string | null;
	/** Optional, error-specific extra data the service emitted. */
	details?: Record<string, unknown> | null;
	/** Server-issued correlation ID from the `x-request-id` response header. */
	requestId?: string | null;
}

/**
 * Raised when the API returns a non-2xx status code.
 *
 * Concrete subclasses below ({@link AuthError}, {@link NotFoundError},
 * etc.) cover the common status codes; an `ApiError` instance is returned
 * for any other non-2xx response.
 */
export class ApiError extends DonationsEmbedError {
	readonly statusCode: number;
	readonly code: string | null;
	override readonly message: string;
	readonly details: Record<string, unknown> | null;
	readonly requestId: string | null;

	constructor(statusCode: number, message: string, init: ApiErrorInit = {}) {
		const code = init.code ?? null;
		const requestId = init.requestId ?? null;
		const prefix =
			code !== null ? `[${statusCode} ${code}]` : `[${statusCode}]`;
		const formatted =
			requestId !== null
				? `${prefix} ${message} (request_id=${requestId})`
				: `${prefix} ${message}`;
		// Pass the bare message to `Error` so `err.message` reads cleanly,
		// then override `toString()` to produce the formatted version with
		// the bracketed prefix and request id. Production callers typically
		// log `String(err)` (which calls `toString`) — they get the rich
		// form. Code that introspects `err.message` directly gets the bare
		// human string without prefix noise.
		super(message);
		this.name = "ApiError";
		this.statusCode = statusCode;
		this.code = code;
		this.message = message;
		this.details = init.details ?? null;
		this.requestId = requestId;
		// Stash the formatted form so `toString()` can return it.
		Object.defineProperty(this, "_formatted", {
			value: formatted,
			enumerable: false,
			writable: false,
		});
		Object.setPrototypeOf(this, new.target.prototype);
	}

	override toString(): string {
		// `Error.prototype.toString()` returns "<name>: <message>". For our
		// API errors, callers want the bracketed prefix + request id so
		// they can grep logs. We synthesize the rich form here.
		const formatted = (this as unknown as { _formatted?: string })._formatted;
		return formatted ? `${this.name}: ${formatted}` : super.toString();
	}
}

/**
 * Raised on a `401 Unauthorized` response.
 *
 * Common causes: revoked secret key, malformed bearer token, expired
 * session, or the token was issued for a different environment (test vs.
 * live) than the URL being called.
 */
export class AuthError extends ApiError {
	constructor(statusCode: number, message: string, init?: ApiErrorInit) {
		super(statusCode, message, init);
		this.name = "AuthError";
		Object.setPrototypeOf(this, new.target.prototype);
	}
}

/**
 * Raised on a `403 Forbidden` response.
 *
 * Common causes: the secret key has been frozen by automatic protection,
 * the caller's RBAC scope is insufficient, or the action is disabled for
 * the organization.
 */
export class ForbiddenError extends ApiError {
	constructor(statusCode: number, message: string, init?: ApiErrorInit) {
		super(statusCode, message, init);
		this.name = "ForbiddenError";
		Object.setPrototypeOf(this, new.target.prototype);
	}
}

/**
 * Raised on a `404 Not Found` response.
 *
 * Note: cross-organization lookups collapse to `404` to avoid confirming
 * that an object exists in another tenant.
 */
export class NotFoundError extends ApiError {
	constructor(statusCode: number, message: string, init?: ApiErrorInit) {
		super(statusCode, message, init);
		this.name = "NotFoundError";
		Object.setPrototypeOf(this, new.target.prototype);
	}
}

/**
 * Raised on `400 Bad Request` or `422 Unprocessable Entity`.
 *
 * The originating request body failed schema validation. Inspect
 * `details` for the offending field path (e.g.
 * `{ loc: ["body", "amount_cents"] }`).
 */
export class ValidationError extends ApiError {
	constructor(statusCode: number, message: string, init?: ApiErrorInit) {
		super(statusCode, message, init);
		this.name = "ValidationError";
		Object.setPrototypeOf(this, new.target.prototype);
	}
}

/**
 * Raised on a `409 Conflict` response.
 *
 * Common causes: attempting to refund a donation that is already fully
 * refunded, or cancelling a recurring schedule whose state forbids the
 * transition.
 */
export class ConflictError extends ApiError {
	constructor(statusCode: number, message: string, init?: ApiErrorInit) {
		super(statusCode, message, init);
		this.name = "ConflictError";
		Object.setPrototypeOf(this, new.target.prototype);
	}
}

/** Raised on a `410 Gone` response (terminal session error). */
export class GoneError extends ApiError {
	constructor(statusCode: number, message: string, init?: ApiErrorInit) {
		super(statusCode, message, init);
		this.name = "GoneError";
		Object.setPrototypeOf(this, new.target.prototype);
	}
}

/**
 * Raised on a `429 Too Many Requests` response.
 *
 * The caller should wait `retryAfterSeconds` before retrying. The SDK
 * does not auto-retry rate-limited requests by default — back-pressure
 * is a caller-controlled concern.
 */
export class RateLimitError extends ApiError {
	readonly retryAfterSeconds: number | null;

	constructor(
		statusCode: number,
		message: string,
		init: ApiErrorInit & { retryAfterSeconds?: number | null } = {},
	) {
		super(statusCode, message, init);
		this.name = "RateLimitError";
		this.retryAfterSeconds = init.retryAfterSeconds ?? null;
		Object.setPrototypeOf(this, new.target.prototype);
	}
}

/**
 * Raised on a `502 Bad Gateway` response.
 *
 * Indicates an upstream payment-processor failure. The original request
 * is safe to retry — it has not been performed.
 */
export class BadGatewayError extends ApiError {
	constructor(statusCode: number, message: string, init?: ApiErrorInit) {
		super(statusCode, message, init);
		this.name = "BadGatewayError";
		Object.setPrototypeOf(this, new.target.prototype);
	}
}

/** Raised on a `503 Service Unavailable` response. */
export class ServiceUnavailableError extends ApiError {
	constructor(statusCode: number, message: string, init?: ApiErrorInit) {
		super(statusCode, message, init);
		this.name = "ServiceUnavailableError";
		Object.setPrototypeOf(this, new.target.prototype);
	}
}

/** Base class for webhook signature-verification failures. */
export class WebhookError extends DonationsEmbedError {
	constructor(message: string) {
		super(message);
		this.name = "WebhookError";
		Object.setPrototypeOf(this, new.target.prototype);
	}
}

/**
 * Raised when webhook signature verification fails.
 *
 * This may indicate a wrong shared secret, a tampered request body, or
 * that the signature header was not produced by 1st Flock. Callers MUST
 * return an HTTP 401 (or drop the request) without enqueueing the event.
 */
export class WebhookSignatureError extends WebhookError {
	constructor(message: string) {
		super(message);
		this.name = "WebhookSignatureError";
		Object.setPrototypeOf(this, new.target.prototype);
	}
}

/**
 * Raised when the webhook timestamp is outside the 5-minute tolerance.
 *
 * This is a replay-prevention check; callers MUST treat it as a
 * verification failure and return `401` without processing the event.
 */
export class WebhookTimestampError extends WebhookError {
	constructor(message: string) {
		super(message);
		this.name = "WebhookTimestampError";
		Object.setPrototypeOf(this, new.target.prototype);
	}
}

/**
 * Raised when the signature header is structurally malformed.
 *
 * Examples: missing `t=` segment, no `v1=` segments, non-integer
 * timestamp, etc. The request did not parse as a signed delivery.
 */
export class WebhookFormatError extends WebhookError {
	constructor(message: string) {
		super(message);
		this.name = "WebhookFormatError";
		Object.setPrototypeOf(this, new.target.prototype);
	}
}
