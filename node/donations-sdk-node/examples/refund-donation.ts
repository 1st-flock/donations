/**
 * Refund a donation by ID. Usage:
 *
 * ```sh
 * FLOCK_SECRET_KEY=sk_live_... node --import tsx examples/refund-donation.ts <donation-id> [amount-cents]
 * ```
 *
 * If the second argument is omitted the donation is refunded in full.
 */

import {
	ConflictError,
	Client,
	NotFoundError,
	idempotencyKey,
} from "@1st-flock/donations-embed-node";

async function main(): Promise<void> {
	const apiKey = process.env.FLOCK_SECRET_KEY;
	if (!apiKey) {
		throw new Error("FLOCK_SECRET_KEY environment variable is required");
	}
	const [donationId, amountStr] = process.argv.slice(2);
	if (!donationId) {
		throw new Error(
			"usage: refund-donation.ts <donation-id> [amount-cents]",
		);
	}

	const client = new Client({ apiKey });

	const params = amountStr ? { amountCents: Number.parseInt(amountStr, 10) } : {};
	try {
		const refund = await client.refundDonation(donationId, params, {
			// Tag the key with the use-case so observability tooling can
			// group refund retries together.
			idempotencyKey: idempotencyKey("refund"),
		});
		console.log(
			`refunded donation=${refund.donation_id} amount=${refund.refund_amount_cents}c at ${refund.refunded_at}`,
		);
	} catch (err) {
		if (err instanceof NotFoundError) {
			console.error(`donation ${donationId} not found`);
			process.exitCode = 2;
			return;
		}
		if (err instanceof ConflictError) {
			console.error(
				`donation ${donationId} cannot be refunded in its current state: ${err.message}`,
			);
			process.exitCode = 3;
			return;
		}
		throw err;
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
