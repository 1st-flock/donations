/**
 * TypeScript SDK validation driver.
 *
 * Reads the orchestrator-emitted descriptor at $SANDBOX_JSON (default
 * /tmp/sandbox.json), connects to the running main-api with the seeded
 * sandbox sk, and exercises the four customer-facing surfaces the
 * @1st-flock/donations-embed-node package vends:
 *
 *   1. listDonations    — must return the donation seeded by the
 *                         test_real_donor_flow.py card flow.
 *   2. getDonation      — must round-trip the same row.
 *   3. refundDonation   — partial refund (1¢) against the real donation,
 *                         which the embed forwards to the processor sandbox; the
 *                         response carries a real processor_refund_id.
 *   4. testWebhook      — fires a synthetic donation.completed event;
 *                         the orchestrator's webhook sink captures the
 *                         delivery + the driver verifies the
 *                         Flock-Signature HMAC.
 *
 * On success: prints PASS + key identifiers to stdout, exits 0.
 * On failure: prints FAIL + the offending error, exits 1.
 *
 * Run from the donations-embed-node package root:
 *
 *   SANDBOX_JSON=/tmp/sandbox.json npx tsx sandbox/validate.ts
 */
import { readFileSync } from "node:fs";

import { Client, verifyWebhook } from "../src/index.js";

interface SandboxDescriptor {
	base_url: string;
	publishable_key: string;
	secret_key: string;
	signing_secret: string;
	webhook_sink_path: string;
	organization_id: string;
	fund_id: string;
}

interface SinkRecord {
	signature: string;
	signature_lower: string;
	body: string;
	timestamp_received: string;
}

async function main(): Promise<void> {
	const descriptorPath = process.env.SANDBOX_JSON ?? "/tmp/sandbox.json";
	const cfg: SandboxDescriptor = JSON.parse(
		readFileSync(descriptorPath, "utf-8"),
	);

	const client = new Client({
		apiKey: cfg.secret_key,
		baseUrl: cfg.base_url,
	});

	console.log(`[TS] base_url=${cfg.base_url}`);
	console.log(`[TS] sk_prefix=${cfg.secret_key.slice(0, 12)}…`);

	// 1. listDonations — pick up whatever the Plaid/card tests just wrote.
	const list = await client.listDonations({ limit: 10 });
	console.log(`[TS] listDonations → ${list.donations.length} items`);
	if (list.donations.length === 0) {
		throw new Error(
			"expected at least 1 donation seeded by test_real_donor_flow.py; " +
				"run the Plaid+card pytest BEFORE this driver",
		);
	}
	const target = list.donations[0];
	console.log(
		`[TS] target donation id=${target.id} ` +
			`gross=${target.gross_amount_cents} status=${target.status}`,
	);

	// 2. getDonation — round-trip the same row.
	const detail = await client.getDonation(target.id);
	if (detail.id !== target.id) {
		throw new Error(`getDonation id mismatch: ${detail.id} vs ${target.id}`);
	}
	console.log(
		`[TS] getDonation → confirmation_id=${detail.confirmation_id} ` +
			`gross=${detail.gross_amount_cents} cents`,
	);

	// 3. refundDonation — issue a real 1¢ refund through processor sandbox.
	const refund = await client.refundDonation(target.id, {
		amountCents: 1,
		reason: "ts-sdk-validate",
	});
	console.log(
		`[TS] refundDonation → processor_refund_id=${refund.processor_refund_id} ` +
			`refund_amount=${refund.refund_amount_cents} cents`,
	);

	// 4. testWebhook — fire a synthetic donation.completed + verify the
	// HMAC signature on the captured envelope.
	const test = await client.testWebhook("donation.completed");
	console.log(`[TS] testWebhook → event_id=${test.event_id}`);

	// Wait for the sink to log the synthetic delivery.
	const deadlineMs = Date.now() + 15_000;
	let captured: SinkRecord | null = null;
	while (Date.now() < deadlineMs) {
		const lines = readFileSync(cfg.webhook_sink_path, "utf-8")
			.split("\n")
			.filter((l) => l.trim());
		for (let i = lines.length - 1; i >= 0; i--) {
			const rec: SinkRecord = JSON.parse(lines[i]);
			let body: { id?: string };
			try {
				body = JSON.parse(rec.body);
			} catch {
				continue;
			}
			if (body.id === test.event_id) {
				captured = rec;
				break;
			}
		}
		if (captured) break;
		await new Promise((r) => setTimeout(r, 250));
	}
	if (!captured) {
		throw new Error(
			`synthetic webhook event ${test.event_id} never landed at ${cfg.webhook_sink_path}`,
		);
	}

	const sig = captured.signature || captured.signature_lower;
	const event = verifyWebhook(captured.body, sig, cfg.signing_secret);
	console.log(
		`[TS] verifyWebhook → event.id=${event.id} type=${event.type} ` +
			`sig_v1_prefix=${sig
				.split(",")
				.find((p) => p.startsWith("v1="))
				?.slice(3, 19)}…`,
	);

	console.log("[TS] PASS");
}

main().catch((e: unknown) => {
	console.error("[TS] FAIL", e);
	process.exit(1);
});
