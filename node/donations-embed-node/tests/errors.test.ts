/**
 * Error-hierarchy tests — ensure typed errors carry their fields and the
 * `instanceof` chain works across re-export boundaries.
 */

import { describe, expect, it } from "vitest";
import {
	ApiError,
	AuthError,
	BadGatewayError,
	ConflictError,
	DonationsEmbedError,
	ForbiddenError,
	GoneError,
	NotFoundError,
	RateLimitError,
	ServiceUnavailableError,
	ValidationError,
	WebhookError,
	WebhookFormatError,
	WebhookSignatureError,
	WebhookTimestampError,
} from "../src/index.js";

describe("error hierarchy — instanceof chains", () => {
	it("ApiError is a DonationsEmbedError", () => {
		const err = new ApiError(500, "boom");
		expect(err).toBeInstanceOf(DonationsEmbedError);
		expect(err).toBeInstanceOf(Error);
	});

	const cases: Array<[string, ApiError]> = [
		["AuthError", new AuthError(401, "auth")],
		["ForbiddenError", new ForbiddenError(403, "fbn")],
		["NotFoundError", new NotFoundError(404, "nf")],
		["ValidationError", new ValidationError(400, "val")],
		["ConflictError", new ConflictError(409, "conf")],
		["GoneError", new GoneError(410, "gone")],
		["RateLimitError", new RateLimitError(429, "rl")],
		["BadGatewayError", new BadGatewayError(502, "bg")],
		["ServiceUnavailableError", new ServiceUnavailableError(503, "su")],
	];
	for (const [name, instance] of cases) {
		it(`${name} is an ApiError, DonationsEmbedError, and Error`, () => {
			expect(instance).toBeInstanceOf(ApiError);
			expect(instance).toBeInstanceOf(DonationsEmbedError);
			expect(instance).toBeInstanceOf(Error);
		});
	}

	it("WebhookSignatureError is a WebhookError + DonationsEmbedError", () => {
		const err = new WebhookSignatureError("nope");
		expect(err).toBeInstanceOf(WebhookError);
		expect(err).toBeInstanceOf(DonationsEmbedError);
	});

	it("WebhookFormatError is a WebhookError", () => {
		expect(new WebhookFormatError("x")).toBeInstanceOf(WebhookError);
	});

	it("WebhookTimestampError is a WebhookError", () => {
		expect(new WebhookTimestampError("x")).toBeInstanceOf(WebhookError);
	});
});

describe("ApiError — formatted message", () => {
	it("includes the status code and the human message", () => {
		const err = new ApiError(500, "boom");
		expect(err.message).toBe("boom");
		expect(String(err)).toContain("[500]");
		expect(String(err)).toContain("boom");
	});

	it("includes the optional code in the bracketed prefix", () => {
		const err = new ApiError(409, "already cancelled", {
			code: "already_cancelled",
		});
		expect(err.code).toBe("already_cancelled");
		expect(String(err)).toContain("[409 already_cancelled]");
	});

	it("appends the request id when provided", () => {
		const err = new ApiError(500, "boom", { requestId: "req_abc123" });
		expect(err.requestId).toBe("req_abc123");
		expect(String(err)).toContain("request_id=req_abc123");
	});

	it("captures details on the field", () => {
		const details = { field: "amount_cents" };
		const err = new ValidationError(422, "bad", { details });
		expect(err.details).toEqual(details);
	});
});

describe("RateLimitError — retryAfterSeconds", () => {
	it("captures retryAfterSeconds when supplied", () => {
		const err = new RateLimitError(429, "slow down", {
			retryAfterSeconds: 12.5,
		});
		expect(err.retryAfterSeconds).toBe(12.5);
	});

	it("defaults to null when retryAfterSeconds is omitted", () => {
		const err = new RateLimitError(429, "slow down");
		expect(err.retryAfterSeconds).toBeNull();
	});
});
