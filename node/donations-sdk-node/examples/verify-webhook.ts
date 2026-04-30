/**
 * Express middleware that verifies an inbound webhook delivery and
 * dispatches typed branches per event type.
 *
 * Wire it onto a route that captures the **raw** body bytes:
 *
 * ```ts
 * import express from "express";
 * import { handleFlockWebhook } from "./verify-webhook.js";
 *
 * const app = express();
 * // express.raw() preserves the body bytes — req.body is a Buffer.
 * app.post(
 *   "/webhooks/flock",
 *   express.raw({ type: "application/json" }),
 *   handleFlockWebhook,
 * );
 * ```
 *
 * The middleware returns:
 * - `400 Bad Request` if the signature header is structurally malformed
 *   or the body is not a known event shape (callers should not retry).
 * - `401 Unauthorized` for signature mismatches and stale timestamps
 *   (callers MUST drop the request without enqueueing it).
 * - `204 No Content` on success — the platform's retry policy treats
 *   2xx as "delivered, do not retry".
 */

import type { NextFunction, Request, Response } from "express";
import {
	WebhookFormatError,
	WebhookSignatureError,
	WebhookTimestampError,
	verifyWebhook,
} from "@1st-flock/donations-embed-node";

const SECRET = process.env.FLOCK_WEBHOOK_SECRET ?? "";
if (!SECRET) {
	throw new Error("FLOCK_WEBHOOK_SECRET environment variable is required");
}

export function handleFlockWebhook(
	req: Request,
	res: Response,
	_next: NextFunction,
): void {
	const signature = req.header("flock-signature");
	if (!signature) {
		res.status(400).send("missing flock-signature header");
		return;
	}
	// Express with express.raw() exposes the body bytes as a Buffer.
	const body = req.body as Buffer;

	let event: ReturnType<typeof verifyWebhook>;
	try {
		event = verifyWebhook(body, signature, SECRET);
	} catch (err) {
		if (
			err instanceof WebhookSignatureError ||
			err instanceof WebhookTimestampError
		) {
			res.status(401).send("verification failed");
			return;
		}
		if (err instanceof WebhookFormatError) {
			res.status(400).send("malformed delivery");
			return;
		}
		throw err;
	}

	switch (event.type) {
		case "donation.completed":
			console.log("donation completed:", event.data.object.id);
			break;
		case "donation.refunded":
			console.log("donation refunded:", event.data.object.refund_amount_cents);
			break;
		case "recurring.activated":
			console.log("recurring activated:", event.data.object.id);
			break;
		case "key.frozen":
			console.warn("key frozen:", event.data.object.reason);
			break;
		default:
			// Unhandled event types are still valid deliveries — return 204
			// so the platform stops retrying.
			break;
	}
	res.status(204).end();
}
