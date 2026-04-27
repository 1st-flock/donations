/**
 * Event mapping — translate the 5 host CustomEvents fired by
 * `<flock-donate>` into idiomatic React `on*` callback props.
 *
 * The web component fires every event with `bubbles: true` and
 * `composed: true`, so listeners attached on the underlying element
 * (or any ancestor) receive them. We attach DIRECTLY on the element so
 * we don't catch unrelated events that happened to bubble up through
 * the host's React tree.
 */

import type {
	FlockDonationClosedDetail,
	FlockDonationCompleteDetail,
	FlockDonationFailedDetail,
	FlockDonationOpenedDetail,
	FlockDonationStepDetail,
} from "@1st-flock/donations-embed";

/** React handler-prop names + their underlying CustomEvent type names. */
export interface FlockDonateEventProps {
	/** Fired once when the embed is shown (inline mount, modal/drawer open). */
	onOpened?: (detail: FlockDonationOpenedDetail) => void;
	/** Fired on every donor flow step transition. */
	onStep?: (detail: FlockDonationStepDetail) => void;
	/** Fired when a donation completes successfully. */
	onComplete?: (detail: FlockDonationCompleteDetail) => void;
	/** Fired when the donor flow fails (declined, gateway error, etc.). */
	onFailed?: (detail: FlockDonationFailedDetail) => void;
	/** Fired when the donor abandons / closes the embed without completing. */
	onClosed?: (detail: FlockDonationClosedDetail) => void;
}

/** Lookup table — React handler prop → corresponding CustomEvent name. */
export const EVENT_MAPPINGS: Readonly<
	Record<keyof FlockDonateEventProps, string>
> = {
	onOpened: "flock-donation-opened",
	onStep: "flock-donation-step",
	onComplete: "flock-donation-complete",
	onFailed: "flock-donation-failed",
	onClosed: "flock-donation-closed",
} as const;

/**
 * Internal record of every listener we registered, keyed by the
 * CustomEvent name. We need this so we can detach the same function
 * reference on cleanup — passing a fresh wrapper into removeEventListener
 * silently no-ops.
 */
export type ListenerRegistry = Map<string, EventListener>;

/**
 * Attach every supplied event handler to `element`. Returns a fresh
 * registry the caller hands back to {@link detachEventHandlers} on
 * cleanup.
 *
 * Handlers that are `undefined` are skipped — no listener registered, no
 * cleanup needed. We tolerate handlers throwing inside the React
 * render-flow boundary because the web component's `emitDonationEvent`
 * already swallows listener errors so the embed stays stable; we only
 * unwrap the `detail` field here.
 */
export function attachEventHandlers(
	element: HTMLElement,
	handlers: FlockDonateEventProps,
): ListenerRegistry {
	const registry: ListenerRegistry = new Map();
	for (const [propName, eventName] of Object.entries(EVENT_MAPPINGS)) {
		const handler = handlers[propName as keyof FlockDonateEventProps];
		if (handler === undefined) continue;
		const listener: EventListener = (e) => {
			const detail = (e as CustomEvent<unknown>).detail;
			// The TypeScript types narrow each handler to its specific
			// detail interface; at runtime we trust the web component
			// to emit the right shape per event name.
			(handler as (d: unknown) => void)(detail);
		};
		element.addEventListener(eventName, listener);
		registry.set(eventName, listener);
	}
	return registry;
}

/**
 * Detach every listener tracked in `registry` from `element`. Safe to
 * call with an empty registry.
 */
export function detachEventHandlers(
	element: HTMLElement,
	registry: ListenerRegistry,
): void {
	for (const [eventName, listener] of registry.entries()) {
		element.removeEventListener(eventName, listener);
	}
	registry.clear();
}
