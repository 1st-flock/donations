/**
 * Model + discriminated-union runtime tests.
 *
 * The TypeScript types are erased at runtime so most of the safety lives
 * in the compiler — these tests just exercise the runtime guard
 * (`isWebhookEvent`) and confirm the canonical fixtures parse to the
 * right discriminated branch.
 */

import { describe, expect, it } from "vitest";
import {
	isWebhookEvent,
	WEBHOOK_EVENT_TYPES,
	type WebhookEvent,
} from "../src/index.js";
import { ALL_FIXTURES } from "./fixtures/webhook-events.js";

describe("WEBHOOK_EVENT_TYPES — exhaustive type list", () => {
	it("includes every event documented in the OpenAPI spec", () => {
		expect(WEBHOOK_EVENT_TYPES).toEqual([
			"donation.created",
			"donation.completed",
			"donation.failed",
			"donation.refunded",
			"recurring.activated",
			"recurring.payment_succeeded",
			"recurring.payment_failed",
			"recurring.cancelled",
			"key.frozen",
		]);
	});
});

describe("isWebhookEvent — runtime shape guard", () => {
	it("returns true for every canonical fixture", () => {
		for (const eventType of Object.keys(ALL_FIXTURES)) {
			const body = ALL_FIXTURES[eventType] as Buffer;
			const parsed = JSON.parse(body.toString("utf8"));
			expect(isWebhookEvent(parsed)).toBe(true);
		}
	});

	it("returns false for null / non-objects", () => {
		expect(isWebhookEvent(null)).toBe(false);
		expect(isWebhookEvent(undefined)).toBe(false);
		expect(isWebhookEvent("string")).toBe(false);
		expect(isWebhookEvent(42)).toBe(false);
		expect(isWebhookEvent([])).toBe(false);
	});

	it("returns false when required envelope fields are missing", () => {
		expect(isWebhookEvent({})).toBe(false);
		expect(
			isWebhookEvent({
				type: "donation.completed",
				created: 1,
				live_mode: true,
				data: { object: {} },
			}),
		).toBe(false); // missing id
		expect(
			isWebhookEvent({
				id: "evt",
				created: 1,
				live_mode: true,
				data: { object: {} },
			}),
		).toBe(false); // missing type
	});

	it("returns false when type is not a recognized discriminator", () => {
		expect(
			isWebhookEvent({
				id: "evt",
				type: "donation.unknown",
				created: 1,
				live_mode: true,
				data: { object: {} },
			}),
		).toBe(false);
	});

	it("returns false when data.object is missing or non-object", () => {
		expect(
			isWebhookEvent({
				id: "evt",
				type: "donation.completed",
				created: 1,
				live_mode: true,
				data: {},
			}),
		).toBe(false);
		expect(
			isWebhookEvent({
				id: "evt",
				type: "donation.completed",
				created: 1,
				live_mode: true,
				data: { object: "string" },
			}),
		).toBe(false);
	});
});

describe("WebhookEvent — discriminator narrowing", () => {
	it("narrows event.data.object based on event.type", () => {
		const body = ALL_FIXTURES["donation.refunded"] as Buffer;
		const event = JSON.parse(body.toString("utf8")) as WebhookEvent;
		// We assert at runtime; the TypeScript narrowing inside the
		// `if` is the contract being tested.
		expect(event.type).toBe("donation.refunded");
		if (event.type === "donation.refunded") {
			expect(typeof event.data.object.refund_amount_cents).toBe("number");
		}
	});

	it("narrows recurring.activated to include the optional donation field", () => {
		const body = ALL_FIXTURES["recurring.activated"] as Buffer;
		const event = JSON.parse(body.toString("utf8")) as WebhookEvent;
		expect(event.type).toBe("recurring.activated");
		if (event.type === "recurring.activated") {
			expect(event.data.object.amount_cents).toBeGreaterThan(0);
			expect(event.data.object.interval).toBe("monthly");
		}
	});

	it("narrows key.frozen to its dedicated payload shape", () => {
		const body = ALL_FIXTURES["key.frozen"] as Buffer;
		const event = JSON.parse(body.toString("utf8")) as WebhookEvent;
		expect(event.type).toBe("key.frozen");
		if (event.type === "key.frozen") {
			expect(event.data.object.reason).toBe("card_testing_detected");
			expect(event.data.object.pk_prefix).toMatch(/^pk_/);
		}
	});
});
