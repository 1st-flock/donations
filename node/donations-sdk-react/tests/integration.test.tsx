/**
 * Cross-package integration smoke test — Plan 4 Phase H V5.
 *
 * Drives the three published npm packages together to confirm they
 * compose correctly in a realistic application:
 *
 *   - `@1st-flock/donations-embed`         (browser web component)
 *   - `@1st-flock/donations-embed-react`   (React wrapper)
 *   - `@1st-flock/donations-embed-node`    (server SDK + webhook verifier)
 *
 * This is a minimal smoke check, not a re-run of any package's own
 * suite. It asserts:
 *
 *   1. Importing the React wrapper auto-registers the underlying
 *      `<flock-donate>` custom element.
 *   2. Mounting `<FlockDonate publishableKey="pk_test_..." />` renders
 *      a real `<flock-donate>` element with the right attribute.
 *   3. The Node SDK's `Client` constructor accepts a sandbox secret
 *      key without exception.
 *   4. The Node SDK's `verifyWebhook` round-trips a payload signed
 *      with our test helper into a typed `WebhookEvent`.
 *
 * Failures here mean a downstream consumer's "first 5 minutes" path
 * (paste React component, drop in webhook handler) is broken — even
 * if every per-package test still passes individually.
 */

import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";
import {
	Client,
	type DonationCompletedEvent,
	verifyWebhook,
} from "@1st-flock/donations-embed-node";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FlockDonate } from "../src/index.js";

afterEach(() => cleanup());

/** Local copy of the platform signer so the test stays self-contained. */
function signFlockHeader(
	secret: string,
	timestamp: number,
	body: Buffer,
): string {
	const hmac = createHmac("sha256", secret);
	hmac.update(`${timestamp}.`, "utf8");
	hmac.update(body);
	return `t=${timestamp},v1=${hmac.digest("hex")}`;
}

describe("cross-package integration", () => {
	it("React wrapper auto-registers the <flock-donate> custom element", () => {
		// Importing FlockDonate transitively imports
		// @1st-flock/donations-embed which calls customElements.define
		// during module evaluation. By the time the test runs the element
		// must be in the registry.
		expect(window.customElements.get("flock-donate")).toBeDefined();
	});

	it("mounts <FlockDonate publishableKey='pk_test_x' /> and the underlying element renders", () => {
		render(<FlockDonate publishableKey="pk_test_integration_smoke" />);
		const el = document.querySelector("flock-donate");
		expect(el).not.toBeNull();
		expect(el?.tagName.toLowerCase()).toBe("flock-donate");
		expect(el?.getAttribute("publishable-key")).toBe(
			"pk_test_integration_smoke",
		);
	});

	it("Node SDK Client constructor accepts a sandbox secret key", () => {
		const client = new Client({
			apiKey: "sk_test_integration_smoke_key_value_zz",
			baseUrl: "https://api.sandbox.1stflock.com",
		});
		expect(client).toBeInstanceOf(Client);
		// The Client surface advertised in the README — these methods MUST
		// exist as functions on the instance.
		expect(typeof client.listDonations).toBe("function");
		expect(typeof client.getDonation).toBe("function");
		expect(typeof client.refundDonation).toBe("function");
		expect(typeof client.listRecurring).toBe("function");
		expect(typeof client.cancelRecurring).toBe("function");
		expect(typeof client.testWebhook).toBe("function");
	});

	it("Node SDK verifyWebhook round-trips a signed donation.completed payload", () => {
		const secret = "whsec_integration_smoke_fixture_key";
		// Use the current clock so the default 5-minute tolerance window
		// always accepts this payload regardless of when the suite runs.
		const timestamp = Math.floor(Date.now() / 1000);
		const body = Buffer.from(
			JSON.stringify({
				id: "evt_integration_smoke_001",
				type: "donation.completed",
				created: timestamp,
				live_mode: false,
				data: {
					object: {
						id: "8a1b9c4d-1234-4321-9abc-def012345678",
						confirmation_id: "don_integration_smoke",
						donor: {
							name: "Smoke Test Donor",
							email: "smoke@example.com",
						},
						gross_amount_cents: 5175,
						fee_amount_cents: 175,
						net_amount_cents: 5000,
						payment_method: {
							type: "card",
							last4: "4242",
							brand: "visa",
						},
						processor_transaction_id: "txn_smoke_001",
						status: "completed",
						created_at: new Date(timestamp * 1000).toISOString(),
						funds: [
							{
								fund_id: "6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001",
								amount_cents: 5000,
							},
						],
					},
				},
			}),
			"utf8",
		);
		const header = signFlockHeader(secret, timestamp, body);

		const event = verifyWebhook(body, header, secret);

		expect(event.type).toBe("donation.completed");
		// Narrow to the discriminated branch and assert against typed fields.
		const completed = event as DonationCompletedEvent;
		expect(completed.data.object.confirmation_id).toBe("don_integration_smoke");
		expect(completed.data.object.gross_amount_cents).toBe(5175);
		expect(completed.live_mode).toBe(false);
	});
});
