/**
 * Internal constants shared across the SDK.
 *
 * Kept in a tiny module so internal modules (HTTP transport, webhook
 * verifier) can import without dragging in the public surface.
 */

/**
 * Single source of truth for the SDK's marketed version. Every outbound
 * request advertises this in the User-Agent header so the platform can
 * attribute traffic and warn customers running EOL versions.
 */
export const SDK_VERSION = "1.0.0";

/** Default platform API base URL; overridable per-Client. */
export const DEFAULT_BASE_URL = "https://api.1stflock.com";

/** Per-request timeout in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 30_000;

/** Number of additional attempts on retryable failures (5xx + transient). */
export const DEFAULT_MAX_RETRIES = 3;

/**
 * Webhook timestamp tolerance in seconds — per spec §6.7.
 *
 * The verifier rejects deliveries whose timestamp falls outside this
 * window even if the HMAC matches. Customers should not need to override
 * this in production; the parameter exists so unit tests can simulate
 * clock drift.
 */
export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;
