/**
 * `<FlockDonate>` — React wrapper around the `<flock-donate>` web
 * component.
 *
 * Hides the custom-element registration + camelCase / kebab-case
 * attribute translation + CustomEvent → React handler wiring behind a
 * familiar React component API. Importing this module's containing
 * package as a side-effect registers the `<flock-donate>` element on
 * window, so a single `import { FlockDonate } from "..."` is sufficient
 * to render the embed.
 *
 * Why we set attributes manually in a useEffect instead of via JSX
 * spread: React 19 handles custom-element props by checking whether
 * the same name exists as a property on the element (Lit's `@property`
 * creates one), and prefers property assignment over `setAttribute`.
 * For Lit's reflect=false properties, the property assignment never
 * reflects back to the DOM attribute — which means our test selectors
 * (`el.getAttribute("funds")`) wouldn't see the value, and the web
 * component's own `attributeChangedCallback` would never fire. By
 * setting attributes ourselves via `setAttribute`, we bypass the
 * property-vs-attribute heuristic entirely.
 */

import {
	type Ref,
	createElement,
	forwardRef,
	useLayoutEffect,
	useRef,
} from "react";

// Side-effect import — registers the `<flock-donate>` custom element
// (and all its dependent step / portal elements) on the document.
import "@1st-flock/donations-embed";

import {
	type FlockDonateAttributeProps,
	propsToAttributes,
} from "./attribute-mapping.js";
import {
	type FlockDonateEventProps,
	type ListenerRegistry,
	attachEventHandlers,
	detachEventHandlers,
} from "./event-mapping.js";

// Pull the JSX module augmentation in so consumers automatically get
// typed `<flock-donate>` JSX support whenever they import any symbol
// from this package.
import "./jsx-types.js";

/** Props accepted by {@link FlockDonate}. */
export interface FlockDonateProps
	extends FlockDonateAttributeProps,
		FlockDonateEventProps {
	/** Forwarded to the underlying `<flock-donate>` element. */
	className?: string;
	/** Forwarded to the underlying `<flock-donate>` element. */
	id?: string;
	/** Forwarded inline-style block. */
	style?: React.CSSProperties;
}

/**
 * Reconcile attributes on `el` against the desired bag — set the ones
 * that are present, remove the ones that disappeared. Returns nothing.
 */
function syncAttributes(
	el: HTMLElement,
	desired: Record<string, string>,
	previousKeys: Set<string>,
): Set<string> {
	const nextKeys = new Set<string>();
	for (const [name, value] of Object.entries(desired)) {
		nextKeys.add(name);
		if (el.getAttribute(name) !== value) {
			el.setAttribute(name, value);
		}
	}
	// Remove attributes the previous render set that are no longer
	// desired (e.g. coverFees flipped from true → false).
	for (const oldName of previousKeys) {
		if (!nextKeys.has(oldName)) {
			el.removeAttribute(oldName);
		}
	}
	return nextKeys;
}

/**
 * `<FlockDonate>` — render the 1st Flock donation embed.
 *
 * @example
 * ```tsx
 * <FlockDonate
 *   publishableKey="pk_live_..."
 *   mode="modal"
 *   funds={["general", "building"]}
 *   onComplete={(detail) => analytics.track("donation", detail)}
 * />
 * ```
 *
 * The component is a thin wrapper — it does NOT manage donor flow
 * state, validate the publishable key (the web component does that),
 * or hold any cached donation state. Use the React Query / Zustand /
 * etc. of your choice for app-level concerns.
 */
export const FlockDonate = forwardRef<HTMLElement, FlockDonateProps>(
	function FlockDonate(props, forwardedRef) {
		const localRef = useRef<HTMLElement | null>(null);
		const handlersRef = useRef<FlockDonateEventProps>({});
		const registryRef = useRef<ListenerRegistry | null>(null);
		const previousAttrKeys = useRef<Set<string>>(new Set());

		// Keep a stable ref to the current handlers so the registered
		// event listeners always fire the latest function — even when
		// the React parent re-renders with new closures. This avoids
		// re-attaching listeners on every render which would noisily
		// churn through addEventListener / removeEventListener cycles.
		handlersRef.current = {
			onOpened: props.onOpened,
			onStep: props.onStep,
			onComplete: props.onComplete,
			onFailed: props.onFailed,
			onClosed: props.onClosed,
		};

		const setRef = (el: HTMLElement | null): void => {
			localRef.current = el;
			if (el) {
				// Synchronously seed the element's attributes from the
				// current props BEFORE the browser has a chance to fire
				// connectedCallback on the custom element. This avoids
				// the web component's "publishable-key required" warning
				// that would otherwise log on every initial render.
				const desired = propsToAttributes(props);
				previousAttrKeys.current = syncAttributes(
					el,
					desired,
					previousAttrKeys.current,
				);
			}
			if (typeof forwardedRef === "function") {
				forwardedRef(el);
			} else if (forwardedRef !== null && forwardedRef !== undefined) {
				(forwardedRef as { current: HTMLElement | null }).current = el;
			}
		};

		// Reconcile DOM attributes after every COMMIT (re-render) so
		// runtime prop changes propagate. useLayoutEffect runs before
		// the browser paints, matching the synchronous setAttribute
		// path so the timing is consistent across mount + update.
		useLayoutEffect(() => {
			const el = localRef.current;
			if (!el) return;
			const desired = propsToAttributes(props);
			previousAttrKeys.current = syncAttributes(
				el,
				desired,
				previousAttrKeys.current,
			);
		});

		// Attach the host event listeners once on mount and detach on
		// unmount. The listeners route through `handlersRef.current` so
		// we don't need to re-run this effect when handlers change.
		useLayoutEffect(() => {
			const el = localRef.current;
			if (!el) return;
			const stableProxy: FlockDonateEventProps = {
				onOpened: (d) => handlersRef.current.onOpened?.(d),
				onStep: (d) => handlersRef.current.onStep?.(d),
				onComplete: (d) => handlersRef.current.onComplete?.(d),
				onFailed: (d) => handlersRef.current.onFailed?.(d),
				onClosed: (d) => handlersRef.current.onClosed?.(d),
			};
			registryRef.current = attachEventHandlers(el, stableProxy);
			return () => {
				if (registryRef.current) {
					detachEventHandlers(el, registryRef.current);
					registryRef.current = null;
				}
			};
			// Empty dep list is intentional: handlers are read through
			// the ref at fire time, so re-running this effect on every
			// render would just thrash addEventListener / removeEventListener.
		}, []);

		// Render an empty `<flock-donate>` shell — every dynamic
		// attribute is set by the useEffect above. We still pass the
		// host-provided className / id / style here so React can
		// reconcile them through its standard DOM-attribute path
		// (those are real HTML attributes that React recognizes for
		// every element).
		return createElement("flock-donate", {
			ref: setRef as Ref<HTMLElement>,
			className: props.className,
			id: props.id,
			style: props.style,
		});
	},
);
