/**
 * Host event stream — Plan 4E.
 *
 * Five `CustomEvent`s are dispatched on the embed host element AND on the
 * `window` so analytics platforms (which typically attach window-level
 * listeners) can pick them up without having to know the embed's DOM
 * position. All events are `bubbles: true, composed: true` so they escape
 * Shadow DOM and reach host-page listeners attached to ancestor elements.
 *
 * Opt-out: setting the `data-no-analytics` HTML attribute on the host
 * suppresses every event in this stream. The mere presence of the attribute
 * disables emission — value is irrelevant ("", "true", and "false" all
 * disable). This matches the spec: a host that doesn't want analytics
 * doesn't get any events at all, regardless of how the value is encoded.
 *
 * Vendor visibility: nothing in this module synthesizes vendor names. The
 * `userMessage` field on a failure event is supplied by `BackendClient`
 * which already enforces vendor-neutral messages.
 */

// ---------------------------------------------------------------------------
// Event-type taxonomy
// ---------------------------------------------------------------------------

export type FlockDonationEvent =
	| "flock-donation-opened"
	| "flock-donation-step"
	| "flock-donation-complete"
	| "flock-donation-failed"
	| "flock-donation-closed";

export interface FlockDonationOpenedDetail {
	orgId: string;
	source: "inline" | "modal" | "drawer";
}

export interface FlockDonationStepDetail {
	step: number;
	total: number;
	fields: Record<string, unknown>;
}

export interface FlockDonationCompleteDetail {
	/** Amount in dollars (NOT cents) — UX events use the donor-facing unit. */
	amount: number;
	currency: string;
	fund: { id: string; name: string };
	/**
	 * Part of the stable event contract. The embed is one-time only, so
	 * this is always `"one-time"` — the field is kept so host-page
	 * analytics handlers written against v1 keep working unchanged.
	 */
	frequency: string;
	confirmationId: string;
	donor: { email: string; name: string };
}

export interface FlockDonationFailedDetail {
	code: string;
	userMessage: string;
	retryable: boolean;
}

export interface FlockDonationClosedDetail {
	stepReached: number;
	abandonedAt: string;
}

export type EventDetailMap = {
	"flock-donation-opened": FlockDonationOpenedDetail;
	"flock-donation-step": FlockDonationStepDetail;
	"flock-donation-complete": FlockDonationCompleteDetail;
	"flock-donation-failed": FlockDonationFailedDetail;
	"flock-donation-closed": FlockDonationClosedDetail;
};

export type EventDetail<T extends FlockDonationEvent> = EventDetailMap[T];

// ---------------------------------------------------------------------------
// Dispatch helper
// ---------------------------------------------------------------------------

/**
 * Dispatch a `flock-donation-*` event on the host element. The event
 * uses `bubbles: true, composed: true` so it escapes the embed's Shadow
 * DOM and continues bubbling up to `window` — which means analytics
 * platforms that attach window-level listeners receive it without a
 * duplicate emission. Honors `data-no-analytics` (any value, including
 * the literal string "false" — presence of the attribute opts out).
 *
 * @example
 *   emitDonationEvent(this, "flock-donation-opened", {
 *     orgId: this.orgId, source: this.mode
 *   });
 */
export function emitDonationEvent<T extends FlockDonationEvent>(
	host: HTMLElement,
	type: T,
	detail: EventDetail<T>,
): void {
	if (host.hasAttribute("data-no-analytics")) {
		return;
	}
	const event = new CustomEvent(type, {
		detail,
		bubbles: true,
		composed: true,
	});
	try {
		host.dispatchEvent(event);
	} catch {
		// Listener errors must not propagate out of dispatch helpers — the
		// embed must stay silent on hosts that wire flaky listeners. We
		// intentionally do not console.error here per vendor-visibility
		// guidance.
	}
}
