/**
 * Stream every recurring schedule via cursor pagination, optionally
 * filtered by status. Usage:
 *
 * ```sh
 * FLOCK_SECRET_KEY=sk_live_... node --import tsx examples/stream-recurring.ts [active|paused|cancelled]
 * ```
 */

import { Client, type RecurringStatus } from "@1st-flock/donations-embed-node";

async function main(): Promise<void> {
	const apiKey = process.env.FLOCK_SECRET_KEY;
	if (!apiKey) {
		throw new Error("FLOCK_SECRET_KEY environment variable is required");
	}
	const status = process.argv[2] as RecurringStatus | undefined;

	const client = new Client({ apiKey });

	let cursor: string | undefined;
	let total = 0;
	for (;;) {
		const page = await client.listRecurring({
			cursor,
			limit: 100,
			...(status ? { status } : {}),
		});
		for (const r of page.recurring) {
			total += 1;
			console.log(
				`${r.id}\t${r.status}\t${r.amount_cents}c every ${r.interval_count} ${r.interval}\t${r.donor_email}`,
			);
		}
		if (!page.next_cursor) break;
		cursor = page.next_cursor;
	}
	console.log(`---\nstreamed ${total} recurring schedules`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
