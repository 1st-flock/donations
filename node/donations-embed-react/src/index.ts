/**
 * `@1st-flock/donations-embed-react` — React wrapper for the
 * `<flock-donate>` web component.
 *
 * Single-import quickstart:
 *
 * ```tsx
 * import { FlockDonate } from "@1st-flock/donations-embed-react";
 *
 * export function GivePage() {
 *   return (
 *     <FlockDonate
 *       publishableKey="pk_live_..."
 *       mode="modal"
 *       funds={["general", "building"]}
 *       coverFees
 *       onComplete={(detail) => analytics.track("donation", detail)}
 *       onFailed={(detail) => console.error("donation failed", detail)}
 *     />
 *   );
 * }
 * ```
 *
 * Importing this module also registers the `<flock-donate>` custom
 * element on `window` (transitively, via the
 * `@1st-flock/donations-embed` peer). Consumers using raw JSX rather
 * than the wrapper component get JSX typings for free thanks to the
 * module augmentation in `jsx-types.ts`.
 */

export {
	type FlockDonateAttributeProps,
	type FlockDonateFrequency,
	type FlockDonateMode,
	type FlockDonateSuccessMode,
	type FlockDonateTheme,
	ATTRIBUTE_MAPPINGS,
	propsToAttributes,
	valueToAttribute,
} from "./attribute-mapping.js";
export {
	type FlockDonateEventProps,
	type ListenerRegistry,
	EVENT_MAPPINGS,
	attachEventHandlers,
	detachEventHandlers,
} from "./event-mapping.js";
export { FlockDonate, type FlockDonateProps } from "./flock-donate.js";
export type { FlockDonateAttributes } from "./jsx-types.js";

// Re-export the underlying CustomEvent detail types so callers get a
// single import location for the entire surface.
export type {
	FlockDonationClosedDetail,
	FlockDonationCompleteDetail,
	FlockDonationFailedDetail,
	FlockDonationOpenedDetail,
	FlockDonationStepDetail,
} from "@1st-flock/donations-embed";
