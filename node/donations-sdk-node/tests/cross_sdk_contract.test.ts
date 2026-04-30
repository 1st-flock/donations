/**
 * Cross-SDK contract test (Plan 5F).
 *
 * Loads the canonical fixture file at
 * `<worktree-root>/cross-sdk-fixtures/webhook-events.json` and replays
 * every scenario through this SDK's {@link verifyWebhook}. The same JSON
 * file is consumed by the Python and Go contract tests; if all three
 * suites stay green, a webhook signed by main-api is verifiable by any
 * SDK byte-for-byte.
 *
 * The fixture's `expected_signature_v1_hex` field for each happy-path
 * event was produced by main-api's `app/services/finance/embed/webhook_signer.py`
 * — that signer is the source of truth. When updating the fixture,
 * regenerate via main-api directly, never by re-signing through this SDK
 * (which would defeat the contract).
 */

import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
	type WebhookEvent,
	WebhookFormatError,
	WebhookSignatureError,
	WebhookTimestampError,
	verifyWebhook,
} from "../src/index.js";

interface FixtureEvent {
	id: string;
	scenario: string;
	type: string;
	body_unsigned: string;
	ts_offset_from_canonical?: number;
	expected_signature_v1_hex?: string;
	supplied_signature_v1_hex?: string;
	raw_signature_header_override?: string;
	valid: boolean;
	expected_error?: string;
}

interface Fixture {
	version: string;
	shared_secret: string;
	canonical_timestamp: number;
	tolerance_seconds: number;
	error_classes: {
		node: Record<string, string>;
		python: Record<string, string>;
		go: Record<string, string>;
	};
	events: FixtureEvent[];
}

const __dirname_ = dirname(fileURLToPath(import.meta.url));
// Worktree layout: tests/ → ../ (donations-embed-node) → ../ (node) → ../ (donations repo root)
const FIXTURE_PATH = resolve(
	__dirname_,
	"../../../cross-sdk-fixtures/webhook-events.json",
);

function loadFixture(): Fixture {
	let raw: string;
	try {
		raw = readFileSync(FIXTURE_PATH, "utf8");
	} catch (err) {
		throw new Error(
			`canonical cross-SDK fixture missing at ${FIXTURE_PATH}: ${(err as Error).message}`,
		);
	}
	return JSON.parse(raw) as Fixture;
}

const FIXTURE: Fixture = loadFixture();
const SHARED_SECRET = FIXTURE.shared_secret;
const CANONICAL_TS = FIXTURE.canonical_timestamp;
const TOLERANCE = FIXTURE.tolerance_seconds;

// Anchor "now" at the canonical timestamp so happy-path events pass the
// tolerance check; the replay-test event has ts_offset_from_canonical=-3600
// which puts it outside.
const NOW_FOR_TESTS = CANONICAL_TS;

/**
 * Constructor signature of the webhook error subclasses this SDK exposes.
 * All three accept a single `string` message and produce an `Error`
 * subclass instance — `expect(...).toThrow(SomeClass)` accepts this shape.
 */
type WebhookErrorCtor = new (
	message: string,
) => WebhookSignatureError | WebhookTimestampError | WebhookFormatError;

// Map the language-neutral error names in the JSON's `error_classes.node`
// block to the actual exception classes this SDK exports.
const NODE_ERROR_CLASSES: Record<string, WebhookErrorCtor> = {
	WebhookSignatureError,
	WebhookTimestampError,
	WebhookFormatError,
};

/**
 * Compute `HMAC-SHA256(secret, "<ts>." + body)` as lowercase hex. Mirrors
 * the platform-side signer; used to assert byte-equality against the
 * fixture's `expected_signature_v1_hex` so a drift between this SDK's
 * digest derivation and main-api's surfaces here, not in production.
 */
function computeDigest(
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
 * Build the `Flock-Signature` header for a fixture entry. Resolution order
 * mirrors the Python and Go contract tests:
 *   1. raw_signature_header_override (malformed scenarios)
 *   2. supplied_signature_v1_hex (tampered / wrong-digest scenarios)
 *   3. expected_signature_v1_hex (happy-path scenarios)
 */
function signatureHeaderFor(event: FixtureEvent): string {
	if (event.raw_signature_header_override) {
		return event.raw_signature_header_override;
	}
	const ts = CANONICAL_TS + (event.ts_offset_from_canonical ?? 0);
	const digest =
		event.supplied_signature_v1_hex ?? event.expected_signature_v1_hex;
	if (!digest) {
		throw new Error(
			`fixture ${event.id} has no signature digest and no header override`,
		);
	}
	return `t=${ts},v1=${digest}`;
}

describe("cross-SDK contract", () => {
	it("loads the canonical fixture and meets the minimum scenario count", () => {
		expect(FIXTURE.version).toBeTruthy();
		expect(SHARED_SECRET).toBeTruthy();
		expect(CANONICAL_TS).toBeGreaterThan(0);
		expect(TOLERANCE).toBeGreaterThan(0);
		// Plan 5F acceptance: 8+ scenarios covering happy + 3 failure modes.
		expect(FIXTURE.events.length).toBeGreaterThanOrEqual(8);
		const errorCategories = new Set(
			FIXTURE.events
				.filter((e) => !e.valid)
				.map((e) => e.expected_error)
				.filter(Boolean),
		);
		expect(errorCategories).toContain("WebhookSignatureError");
		expect(errorCategories).toContain("WebhookTimestampError");
		expect(errorCategories).toContain("WebhookFormatError");
	});

	const validEvents = FIXTURE.events.filter((e) => e.valid);
	const invalidEvents = FIXTURE.events.filter((e) => !e.valid);

	describe("byte-for-byte signature recompute matches main-api signer", () => {
		for (const event of validEvents) {
			it(`${event.id}`, () => {
				const body = Buffer.from(event.body_unsigned, "utf8");
				const ts = CANONICAL_TS + (event.ts_offset_from_canonical ?? 0);
				const expected = event.expected_signature_v1_hex;
				expect(expected).toBeTruthy();
				expect(computeDigest(SHARED_SECRET, ts, body)).toBe(expected);
			});
		}
	});

	describe("end-to-end verifyWebhook on every valid scenario", () => {
		for (const event of validEvents) {
			it(`${event.id}`, () => {
				const body = Buffer.from(event.body_unsigned, "utf8");
				const header = signatureHeaderFor(event);
				const parsed: WebhookEvent = verifyWebhook(
					body,
					header,
					SHARED_SECRET,
					{
						toleranceSeconds: TOLERANCE,
						now: NOW_FOR_TESTS,
					},
				);
				expect(parsed.type).toBe(event.type);
			});
		}
	});

	describe("invalid scenarios raise the documented error class", () => {
		for (const event of invalidEvents) {
			it(`${event.id} → ${event.expected_error}`, () => {
				const body = Buffer.from(event.body_unsigned, "utf8");
				const header = signatureHeaderFor(event);
				const expectedCls = NODE_ERROR_CLASSES[event.expected_error ?? ""];
				expect(expectedCls).toBeTruthy();
				expect(() =>
					verifyWebhook(body, header, SHARED_SECRET, {
						toleranceSeconds: TOLERANCE,
						now: NOW_FOR_TESTS,
					}),
				).toThrow(expectedCls);
			});
		}
	});

	it("error-class table matches SDK exports", () => {
		// Guards against drift between fixture's `node` error mapping and
		// the actual class names this SDK exposes.
		const declared = FIXTURE.error_classes.node;
		for (const [fixtureName, sdkName] of Object.entries(declared)) {
			const cls = NODE_ERROR_CLASSES[fixtureName];
			if (!cls) {
				throw new Error(
					`fixture declares node.${fixtureName} but SDK has no matching class`,
				);
			}
			// Each class instance carries its name as `.name`. We construct
			// a one-arg instance to read it (the Webhook* classes accept a
			// single string arg).
			const instance = new cls("test");
			expect(instance.name).toBe(sdkName);
		}
	});
});
