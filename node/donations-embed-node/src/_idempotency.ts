/**
 * Idempotency-key helper.
 *
 * The platform's idempotency contract: replaying a request with the same
 * `Idempotency-Key` returns the original response without performing the
 * side effect a second time. Keys are scoped per (`api_key`, `endpoint`)
 * and persisted for 24 hours.
 *
 * This module exposes {@link idempotencyKey}, a tiny convenience wrapper
 * that prefixes a fresh UUID4 with a use-case tag so observability tooling
 * can group related retries (e.g. all `refund:*` keys belong to the
 * refund flow). Callers MAY also supply their own keys directly.
 */

import { randomUUID } from "node:crypto";

/** Match the OpenAPI `Idempotency-Key` schema constraint (max 255 chars). */
const MAX_KEY_LENGTH = 255;

/**
 * Conservative validation for the use-case tag — keep it printable ASCII
 * so the resulting key fits cleanly in HTTP headers and log lines.
 */
const USE_CASE_RE = /^[a-z0-9][a-z0-9_\-.]*$/;

/**
 * Generate a fresh idempotency key tagged with a use-case prefix.
 *
 * The returned key has the form `"<usage>:<uuid4>"`, e.g.
 * `"refund:1f2dab36-2a55-4f11-bdc8-2a2a4a95b001"`. When `usage` is
 * omitted, returns a bare UUID4 with no prefix.
 *
 * @param usage - Optional short tag describing the operation
 *   (`"refund"`, `"cancel-recurring"`, `"replay-confirm"`). When
 *   supplied, must match `^[a-z0-9][a-z0-9_\-.]*$`; an oddly-shaped
 *   tag throws a `TypeError`.
 * @returns A string suitable for the `Idempotency-Key` HTTP header.
 */
export function idempotencyKey(usage?: string): string {
	const uuid = randomUUID();
	if (usage === undefined) {
		return uuid;
	}
	if (typeof usage !== "string" || !USE_CASE_RE.test(usage)) {
		throw new TypeError(
			"idempotency usage must be a non-empty lowercase ASCII tag matching /^[a-z0-9][a-z0-9_\\-.]*$/",
		);
	}
	const key = `${usage}:${uuid}`;
	if (key.length > MAX_KEY_LENGTH) {
		// Practically impossible (use_case + UUID4 is well under 255), but
		// we enforce the contract explicitly so a future caller can't blow
		// past the limit by passing a 250-char tag.
		throw new RangeError(
			`generated idempotency key exceeds ${MAX_KEY_LENGTH} chars`,
		);
	}
	return key;
}
