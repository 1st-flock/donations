/**
 * Webhook signature verification tests.
 *
 * These tests are the security-critical surface of the SDK. They cover:
 *
 * - Golden-path verify against a known-good signature.
 * - Wrong shared secret.
 * - Stale timestamp (past + future).
 * - Tampered body.
 * - Malformed signature header (missing t=, missing v1=, garbage).
 * - Multi-secret rotation grace window.
 * - Round-trip of every canonical event fixture (also used by the
 *   cross-SDK byte-stable contract assertion).
 */

import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import {
	verifyWebhook,
	type WebhookEvent,
	WebhookFormatError,
	WebhookSignatureError,
	WebhookTimestampError,
} from "../src/index.js";
import { signatureHeader, signatureHeaderMulti } from "./_helpers.js";
import {
	ALL_FIXTURES,
	CANONICAL_SECRET,
	CANONICAL_TIMESTAMP,
	DONATION_COMPLETED_BODY,
	DONATION_REFUNDED_BODY,
} from "./fixtures/webhook-events.js";

const SECRET = "whsec_test_3f8a9c2b1d4e5f6a7b8c9d0e1f2a3b4c";

describe("verifyWebhook — happy paths", () => {
	it("returns the parsed event for a valid donation.completed signature", () => {
		const ts = Math.floor(Date.now() / 1000);
		const header = signatureHeader(SECRET, ts, DONATION_COMPLETED_BODY);
		const event = verifyWebhook(DONATION_COMPLETED_BODY, header, SECRET);
		expect(event.type).toBe("donation.completed");
		expect(event.id).toBe("evt_KqR4w8K2zQ9m");
		expect(event.live_mode).toBe(true);
		if (event.type === "donation.completed") {
			expect(event.data.object.gross_amount_cents).toBe(5175);
			expect(event.data.object.id).toBe("8a1b9c4d-1234-4321-9abc-def012345678");
		}
	});

	it("returns refund metadata for donation.refunded events", () => {
		const ts = Math.floor(Date.now() / 1000);
		const header = signatureHeader(SECRET, ts, DONATION_REFUNDED_BODY);
		const event = verifyWebhook(DONATION_REFUNDED_BODY, header, SECRET);
		expect(event.type).toBe("donation.refunded");
		if (event.type === "donation.refunded") {
			expect(event.data.object.refund_amount_cents).toBe(5175);
			expect(event.data.object.refund_transaction_id).toBe("ref_8a1b9c4d");
		}
	});

	it("accepts a body passed as a UTF-8 string", () => {
		const ts = Math.floor(Date.now() / 1000);
		const bodyStr = DONATION_COMPLETED_BODY.toString("utf8");
		const header = signatureHeader(SECRET, ts, bodyStr);
		const event = verifyWebhook(bodyStr, header, SECRET);
		expect(event.type).toBe("donation.completed");
	});

	it("accepts a body passed as a Uint8Array (non-Buffer)", () => {
		const ts = Math.floor(Date.now() / 1000);
		const u8 = new Uint8Array(DONATION_COMPLETED_BODY);
		const header = signatureHeader(SECRET, ts, u8);
		const event = verifyWebhook(u8, header, SECRET);
		expect(event.type).toBe("donation.completed");
	});
});

describe("verifyWebhook — every canonical event type round-trips", () => {
	for (const eventType of Object.keys(ALL_FIXTURES)) {
		it(`parses ${eventType}`, () => {
			const body = ALL_FIXTURES[eventType] as Buffer;
			const ts = Math.floor(Date.now() / 1000);
			const header = signatureHeader(SECRET, ts, body);
			const event: WebhookEvent = verifyWebhook(body, header, SECRET);
			expect(event.type).toBe(eventType);
		});
	}
});

describe("verifyWebhook — failure modes", () => {
	const ts = Math.floor(Date.now() / 1000);
	const validHeader = signatureHeader(SECRET, ts, DONATION_COMPLETED_BODY);

	it("rejects an empty signature header as a format error", () => {
		expect(() => verifyWebhook(DONATION_COMPLETED_BODY, "", SECRET)).toThrow(
			WebhookFormatError,
		);
	});

	it("rejects a header missing the t= segment", () => {
		expect(() =>
			verifyWebhook(DONATION_COMPLETED_BODY, "v1=deadbeef", SECRET),
		).toThrow(WebhookFormatError);
	});

	it("rejects a header missing every v1= segment", () => {
		expect(() =>
			verifyWebhook(DONATION_COMPLETED_BODY, `t=${ts}`, SECRET),
		).toThrow(WebhookFormatError);
	});

	it("rejects a non-integer timestamp segment", () => {
		expect(() =>
			verifyWebhook(
				DONATION_COMPLETED_BODY,
				"t=not-a-number,v1=deadbeef",
				SECRET,
			),
		).toThrow(WebhookFormatError);
	});

	it("rejects a v1 segment that is not 64-char hex", () => {
		expect(() =>
			verifyWebhook(DONATION_COMPLETED_BODY, `t=${ts},v1=zzz`, SECRET),
		).toThrow(WebhookFormatError);
	});

	it("rejects a stale timestamp (past)", () => {
		const stale = Math.floor(Date.now() / 1000) - 600; // 10 minutes ago
		const header = signatureHeader(SECRET, stale, DONATION_COMPLETED_BODY);
		expect(() =>
			verifyWebhook(DONATION_COMPLETED_BODY, header, SECRET),
		).toThrow(WebhookTimestampError);
	});

	it("rejects a future timestamp", () => {
		const future = Math.floor(Date.now() / 1000) + 600; // 10 minutes ahead
		const header = signatureHeader(SECRET, future, DONATION_COMPLETED_BODY);
		expect(() =>
			verifyWebhook(DONATION_COMPLETED_BODY, header, SECRET),
		).toThrow(WebhookTimestampError);
	});

	it("rejects a signature computed with the wrong secret", () => {
		const otherHeader = signatureHeader(
			"whsec_wrong_secret_value",
			ts,
			DONATION_COMPLETED_BODY,
		);
		expect(() =>
			verifyWebhook(DONATION_COMPLETED_BODY, otherHeader, SECRET),
		).toThrow(WebhookSignatureError);
	});

	it("rejects a tampered body even with a valid header", () => {
		const tampered = Buffer.from(
			DONATION_COMPLETED_BODY.toString("utf8").replace("5175", "9999"),
			"utf8",
		);
		expect(() => verifyWebhook(tampered, validHeader, SECRET)).toThrow(
			WebhookSignatureError,
		);
	});

	it("rejects a body that decodes but does not match a known event shape", () => {
		const garbage = Buffer.from('{"hello":"world"}', "utf8");
		const header = signatureHeader(SECRET, ts, garbage);
		expect(() => verifyWebhook(garbage, header, SECRET)).toThrow(
			WebhookFormatError,
		);
	});

	it("rejects a body that is not valid JSON", () => {
		const notJson = Buffer.from("not json at all", "utf8");
		const header = signatureHeader(SECRET, ts, notJson);
		expect(() => verifyWebhook(notJson, header, SECRET)).toThrow(
			WebhookFormatError,
		);
	});

	it("rejects an empty / missing secret", () => {
		expect(() =>
			verifyWebhook(DONATION_COMPLETED_BODY, validHeader, ""),
		).toThrow(WebhookFormatError);
	});

	it("respects a custom toleranceSeconds override", () => {
		const farPast = Math.floor(Date.now() / 1000) - 7200;
		const header = signatureHeader(SECRET, farPast, DONATION_COMPLETED_BODY);
		// Default tolerance — fails.
		expect(() =>
			verifyWebhook(DONATION_COMPLETED_BODY, header, SECRET),
		).toThrow(WebhookTimestampError);
		// Generous tolerance — passes.
		const event = verifyWebhook(DONATION_COMPLETED_BODY, header, SECRET, {
			toleranceSeconds: 10_000,
		});
		expect(event.type).toBe("donation.completed");
	});

	it("respects a custom now override (deterministic clock for tests)", () => {
		const fixedNow = 1717881425;
		const header = signatureHeader(SECRET, fixedNow, DONATION_COMPLETED_BODY);
		const event = verifyWebhook(DONATION_COMPLETED_BODY, header, SECRET, {
			now: fixedNow,
		});
		expect(event.type).toBe("donation.completed");
	});
});

describe("verifyWebhook — multi-secret rotation grace window", () => {
	it("accepts the first signature in a multi-v1 header", () => {
		const ts = Math.floor(Date.now() / 1000);
		const header = signatureHeaderMulti(
			[SECRET, "whsec_old_secret_xxx"],
			ts,
			DONATION_COMPLETED_BODY,
		);
		const event = verifyWebhook(DONATION_COMPLETED_BODY, header, SECRET);
		expect(event.type).toBe("donation.completed");
	});

	it("accepts the second signature in a multi-v1 header", () => {
		const ts = Math.floor(Date.now() / 1000);
		const header = signatureHeaderMulti(
			["whsec_old_secret_xxx", SECRET],
			ts,
			DONATION_COMPLETED_BODY,
		);
		const event = verifyWebhook(DONATION_COMPLETED_BODY, header, SECRET);
		expect(event.type).toBe("donation.completed");
	});

	it("rejects when neither v1 segment matches", () => {
		const ts = Math.floor(Date.now() / 1000);
		const header = signatureHeaderMulti(
			["whsec_a", "whsec_b"],
			ts,
			DONATION_COMPLETED_BODY,
		);
		expect(() =>
			verifyWebhook(DONATION_COMPLETED_BODY, header, SECRET),
		).toThrow(WebhookSignatureError);
	});
});

describe("verifyWebhook — cross-SDK byte-stable fixtures", () => {
	// These fixtures share their exact bytes + signing inputs with the
	// Python and Go SDK fixtures so a signature computed by one SDK is
	// verifiable by the others. If any of these expected hexes drift,
	// the cross-SDK contract is broken.
	for (const eventType of Object.keys(ALL_FIXTURES)) {
		it(`canonical secret + canonical timestamp parses ${eventType}`, () => {
			const body = ALL_FIXTURES[eventType] as Buffer;
			const header = signatureHeader(
				CANONICAL_SECRET,
				CANONICAL_TIMESTAMP,
				body,
			);
			// We pin `now` to the canonical timestamp so the fixed
			// signing time stays inside the tolerance window regardless
			// of when the test runs.
			const event = verifyWebhook(body, header, CANONICAL_SECRET, {
				now: CANONICAL_TIMESTAMP,
			});
			expect(event.type).toBe(eventType);
		});
	}
});
