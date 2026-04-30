/**
 * HMAC-SHA256 webhook signature verification.
 *
 * Wire format on the `Flock-Signature` header (per spec §6.7):
 * ```
 *     t=<unix_ts>,v1=<hmac_sha256_hex>[,v1=<hmac_sha256_hex>]
 * ```
 *
 * A second `v1=` segment is present during a key-rotation grace window so
 * verifiers MAY check either signature without coordinating with the
 * platform. A 5-minute timestamp tolerance prevents replay; payloads
 * outside that window are rejected even when the HMAC matches.
 *
 * This module is byte-compatible with the platform-side signer at
 * `app/services/finance/embed/webhook_signer.py` — any drift is a bug,
 * and the cross-SDK fixtures in `tests/fixtures/webhook-events.ts` mirror
 * the equivalent fixtures in the Python and Go SDKs to guarantee a
 * signature produced by one SDK verifies correctly under the others.
 */

import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
	WebhookFormatError,
	WebhookSignatureError,
	WebhookTimestampError,
} from "./errors.js";
import { type WebhookEvent, isWebhookEvent } from "./models/events.js";

import { DEFAULT_WEBHOOK_TOLERANCE_SECONDS } from "./_const.js";

/** Re-export so callers can import the canonical default tolerance. */
export { DEFAULT_WEBHOOK_TOLERANCE_SECONDS } from "./_const.js";

/** Optional knobs accepted by {@link verifyWebhook}; useful for tests. */
export interface VerifyWebhookOptions {
	/**
	 * Maximum allowed clock skew between the platform and the receiver,
	 * in seconds. Defaults to 5 minutes (per spec §6.7); only override
	 * for unit tests.
	 */
	toleranceSeconds?: number;
	/**
	 * Wall-clock seconds-since-epoch to compare against. Defaults to the
	 * current time (`Date.now() / 1000`); override in tests for
	 * determinism.
	 */
	now?: number;
}

interface ParsedSignatureHeader {
	timestamp: number;
	digests: string[];
}

/**
 * Parse `t=<ts>,v1=<hex>[,v1=<hex>]` into `{ timestamp, digests }`.
 *
 * Throws {@link WebhookFormatError} on any structural problem (missing
 * `t=`, missing `v1=`, non-integer timestamp, etc.). We never silently
 * downgrade to a "did not verify" outcome — a malformed header is its own
 * failure mode the caller may want to log distinctly from a real
 * signature mismatch.
 */
function parseSignatureHeader(header: string): ParsedSignatureHeader {
	if (!header) {
		throw new WebhookFormatError("Flock-Signature header is missing or empty");
	}
	let timestamp: number | null = null;
	const digests: string[] = [];
	for (const raw of header.split(",")) {
		const part = raw.trim();
		if (part.startsWith("t=")) {
			const tsRaw = part.slice(2);
			// Reject leading whitespace, empty string, signs, decimals — the
			// platform always emits a non-negative integer.
			if (!/^\d+$/.test(tsRaw)) {
				throw new WebhookFormatError(
					`timestamp segment in Flock-Signature is not an integer: ${JSON.stringify(part)}`,
				);
			}
			timestamp = Number.parseInt(tsRaw, 10);
		} else if (part.startsWith("v1=")) {
			const digest = part.slice(3);
			if (!/^[0-9a-f]{64}$/.test(digest)) {
				throw new WebhookFormatError(
					`v1 signature segment is not a 64-char hex digest: ${JSON.stringify(part)}`,
				);
			}
			digests.push(digest);
		}
		// Unknown segments (e.g. future `v2=`) are intentionally ignored so
		// the platform can introduce new signature versions without
		// breaking older verifiers.
	}
	if (timestamp === null) {
		throw new WebhookFormatError(
			"Flock-Signature is missing the required t=<unix_ts> segment",
		);
	}
	if (digests.length === 0) {
		throw new WebhookFormatError("Flock-Signature has no v1=<hex> segments");
	}
	return { timestamp, digests };
}

/**
 * Compute `HMAC-SHA256(secret, "<ts>." + body)` as lowercase hex.
 *
 * The dot delimiter is concatenated as raw ASCII bytes so binary bodies
 * never pass through a string-decode step. Mirrors `sign(secret, ts, body)`
 * in the platform-side signer.
 */
function computeExpected(
	secret: string,
	timestamp: number,
	body: Uint8Array,
): string {
	const hmac = createHmac("sha256", secret);
	hmac.update(`${timestamp}.`, "utf8");
	hmac.update(body);
	return hmac.digest("hex");
}

/**
 * Constant-time compare two equal-length hex digests using
 * `timingSafeEqual`. Returns `false` on any length mismatch (which
 * `timingSafeEqual` would otherwise throw on); the regex in
 * {@link parseSignatureHeader} guarantees both inputs are 64 chars in
 * the happy path, but we belt-and-brace the length check anyway.
 */
function constantTimeEqualHex(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	const aBuf = Buffer.from(a, "utf8");
	const bBuf = Buffer.from(b, "utf8");
	return timingSafeEqual(aBuf, bBuf);
}

/**
 * Coerce the body parameter to bytes. The verifier accepts either a
 * string (which we encode as UTF-8 — the platform always emits UTF-8)
 * or a `Uint8Array` / `Buffer` from frameworks that buffer the raw body.
 *
 * **Do not re-serialize JSON** before calling: even a single whitespace
 * difference will invalidate the signature.
 */
function coerceBody(body: string | Uint8Array): Uint8Array {
	if (typeof body === "string") {
		return Buffer.from(body, "utf8");
	}
	return body;
}

/**
 * Verify a webhook delivery and return the parsed event.
 *
 * @param body - The raw request body as received off the wire. **Do not
 *   re-serialize** the JSON before passing it in — even a single
 *   whitespace difference will invalidate the signature. Frameworks that
 *   buffer the body (Express with `express.raw()`, Fastify
 *   `request.rawBody`) provide the bytes directly.
 * @param signature - Value of the `Flock-Signature` request header.
 * @param secret - The HMAC signing secret returned by the platform when
 *   the webhook endpoint was created or its URL was last changed.
 * @param options - Optional tolerance / clock overrides for tests.
 * @returns The parsed {@link WebhookEvent} (a discriminated union member
 *   selected by the `type` discriminator).
 * @throws {@link WebhookFormatError} The signature header does not parse,
 *   or the body is not UTF-8 JSON matching a known event shape.
 * @throws {@link WebhookTimestampError} The timestamp falls outside the
 *   tolerance window. Reject as a replay attempt.
 * @throws {@link WebhookSignatureError} No `v1=` digest matched under
 *   the supplied secret. The body may have been tampered with, the
 *   secret may be wrong, or the request did not originate from
 *   1st Flock.
 */
export function verifyWebhook(
	body: string | Uint8Array,
	signature: string,
	secret: string,
	options: VerifyWebhookOptions = {},
): WebhookEvent {
	const tolerance =
		options.toleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
	if (typeof secret !== "string" || secret.length === 0) {
		throw new WebhookFormatError("secret must be a non-empty string");
	}

	const { timestamp, digests } = parseSignatureHeader(signature);

	const current = options.now ?? Date.now() / 1000;
	if (Math.abs(current - timestamp) > tolerance) {
		throw new WebhookTimestampError(
			`webhook timestamp ${timestamp} is outside the ${tolerance}s tolerance (current=${Math.floor(current)})`,
		);
	}

	const bodyBytes = coerceBody(body);
	const expected = computeExpected(secret, timestamp, bodyBytes);
	let matched = false;
	for (const d of digests) {
		// Iterate ALL digests rather than short-circuiting on the first
		// match so the comparison time is independent of which (if any)
		// digest matched.
		if (constantTimeEqualHex(expected, d)) {
			matched = true;
		}
	}
	if (!matched) {
		throw new WebhookSignatureError(
			"webhook signature did not match — wrong secret or tampered body",
		);
	}

	// Decode the body only after the signature passes — never feed
	// untrusted JSON through a parser before authenticating it.
	let decoded: string;
	try {
		decoded = Buffer.from(bodyBytes).toString("utf8");
	} catch (err) {
		throw new WebhookFormatError(
			`webhook body is not valid UTF-8: ${(err as Error).message}`,
		);
	}
	let payload: unknown;
	try {
		payload = JSON.parse(decoded);
	} catch (err) {
		throw new WebhookFormatError(
			`webhook body did not parse as JSON: ${(err as Error).message}`,
		);
	}

	if (!isWebhookEvent(payload)) {
		throw new WebhookFormatError(
			"webhook body did not match any known event schema",
		);
	}
	return payload;
}
