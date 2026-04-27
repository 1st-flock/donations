/**
 * Focus-trap helper for the modal/drawer portal.
 *
 * Implements the WAI-ARIA Authoring Practices dialog pattern without taking
 * a focus-trap library dependency (every dependency is one more byte in the
 * IIFE bundle and one more potential supply-chain risk for the host page).
 *
 * Behaviour:
 *
 *   1. `activate(container, options?)` — captures the currently-focused
 *      element so it can be restored on `deactivate()`, finds the first
 *      tabbable descendant of `container`, and moves focus to it. Installs
 *      a `keydown` listener on the document that intercepts Tab / Shift+Tab
 *      cycles: if focus would leave the trap, it cycles to the opposite
 *      end. The trap also crosses ShadowRoot boundaries because the donor
 *      flow runs inside a portal `<div role="dialog">` whose tabbable
 *      elements live in nested shadow roots.
 *
 *   2. `deactivate()` — removes the keydown listener and (unless
 *      `restoreFocus: false`) returns focus to the element that was
 *      focused when the trap activated.
 *
 * Why no library? `focus-trap` is ~3KB minified and pulls in `tabbable`
 * which is another ~2KB. Rolling our own keeps the bundle small and lets
 * us cross shadow roots correctly (most libraries flatten only the light
 * DOM, which doesn't work for our nested shadow-root step elements).
 */
const FOCUSABLE_SELECTOR = [
	"a[href]",
	"area[href]",
	"button:not([disabled])",
	"input:not([disabled]):not([type='hidden'])",
	"select:not([disabled])",
	"textarea:not([disabled])",
	"iframe",
	"object",
	"embed",
	"[tabindex]:not([tabindex='-1'])",
	"[contenteditable='true']",
	"audio[controls]",
	"video[controls]",
	"summary",
].join(", ");

/**
 * Walk a tree (including descendant shadow roots) and collect every
 * tabbable element in document/composed order. Hidden elements (display:
 * none, visibility: hidden, the inert attribute) are skipped because the
 * browser's own Tab navigation skips them too.
 */
export function collectTabbables(root: ParentNode): HTMLElement[] {
	const out: HTMLElement[] = [];
	function visit(node: ParentNode): void {
		const direct = node.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
		for (const el of Array.from(direct)) {
			if (isVisuallyTabbable(el)) out.push(el);
		}
		// Recurse into shadow roots so step elements rendered inside the
		// portal's slotted children are included.
		const all = node.querySelectorAll("*");
		for (const child of Array.from(all)) {
			const sr = (child as HTMLElement).shadowRoot;
			if (sr) visit(sr);
		}
	}
	visit(root);
	return out;
}

function isVisuallyTabbable(el: HTMLElement): boolean {
	if (el.hasAttribute("inert")) return false;
	// Explicit tabindex=-1 makes ANY element non-tabbable (even buttons,
	// which are matched by both `button:not([disabled])` AND `[tabindex]`
	// selectors). We check the attribute directly rather than the
	// .tabIndex property because some test environments report -1 for
	// natively-focusable elements that have no explicit attribute set.
	if (el.getAttribute("tabindex") === "-1") return false;
	// Skip elements hidden by computed style. We deliberately AVOID
	// offsetParent / getClientRects checks because they're unreliable in
	// jsdom-style test environments (no real layout) and the trap is
	// otherwise indistinguishable from real browser behaviour. The
	// visibility/display checks below catch the common cases.
	const style = el.ownerDocument.defaultView?.getComputedStyle(el);
	if (style?.visibility === "hidden") return false;
	if (style?.display === "none") return false;
	return true;
}

export interface FocusTrapOptions {
	/**
	 * Element to return focus to when the trap deactivates. Defaults to
	 * `document.activeElement` at activate time. Set to `null` (or pass
	 * `restoreFocus: false`) to suppress restoration.
	 */
	returnFocusTo?: HTMLElement | null;
	/** Skip restoring focus on deactivate. Defaults to false. */
	restoreFocus?: boolean;
	/** Skip the initial focus move into the trap. Defaults to false. */
	skipInitialFocus?: boolean;
}

export interface FocusTrap {
	deactivate(): void;
	/** True while the trap is active. */
	readonly active: boolean;
}

/**
 * Activate a focus trap around `container`. Returns a handle whose
 * `deactivate()` method removes the trap and (by default) restores focus
 * to where it was when activate() was called.
 *
 * The trap is intentionally minimal — it covers the dialog pattern's
 * three requirements: (1) Tab cycles within the trap, (2) Shift+Tab
 * cycles backwards, (3) focus is restored on close. It does NOT block
 * programmatic `.focus()` calls outside the trap (rare in practice; the
 * dialog pattern only requires keyboard cycling).
 */
export function activateFocusTrap(
	container: HTMLElement,
	options: FocusTrapOptions = {},
): FocusTrap {
	const restoreFocus = options.restoreFocus !== false;
	const returnFocusTo: HTMLElement | null =
		options.returnFocusTo !== undefined
			? options.returnFocusTo
			: ((document.activeElement as HTMLElement | null) ?? null);

	let active = true;

	const onKeydown = (event: KeyboardEvent): void => {
		if (!active) return;
		if (event.key !== "Tab") return;
		const tabbables = collectTabbables(container);
		if (tabbables.length === 0) {
			// Nothing focusable inside — block Tab so focus doesn't escape.
			event.preventDefault();
			return;
		}
		const first = tabbables[0];
		const last = tabbables[tabbables.length - 1];
		// `document.activeElement` reports the host element when focus is
		// inside a shadow root; cross the boundary to find the real
		// active element.
		const active$1 = deepActiveElement();
		if (event.shiftKey) {
			if (active$1 === first || !container.contains(asNodeFor(active$1))) {
				event.preventDefault();
				last?.focus();
			}
		} else {
			if (active$1 === last || !container.contains(asNodeFor(active$1))) {
				event.preventDefault();
				first?.focus();
			}
		}
	};

	document.addEventListener("keydown", onKeydown, true);

	if (!options.skipInitialFocus) {
		// Defer to a microtask so the container has a chance to mount any
		// async children (e.g. Lit's async render queue).
		queueMicrotask(() => {
			if (!active) return;
			const tabbables = collectTabbables(container);
			tabbables[0]?.focus();
		});
	}

	return {
		get active(): boolean {
			return active;
		},
		deactivate(): void {
			if (!active) return;
			active = false;
			document.removeEventListener("keydown", onKeydown, true);
			if (
				restoreFocus &&
				returnFocusTo &&
				typeof returnFocusTo.focus === "function"
			) {
				try {
					returnFocusTo.focus();
				} catch {
					// returnFocusTo may have been removed from the DOM; ignore.
				}
			}
		},
	};
}

/**
 * Find the deepest active element across shadow boundaries. The standard
 * `document.activeElement` returns the shadow host when focus is inside
 * its shadow root, which makes our trap's "is focus already at first/last
 * tabbable?" check fail.
 */
export function deepActiveElement(): Element | null {
	let el: Element | null = document.activeElement;
	while (el && (el as HTMLElement).shadowRoot?.activeElement) {
		el = (el as HTMLElement).shadowRoot?.activeElement ?? el;
	}
	return el;
}

/**
 * `Node.contains` requires a Node argument, but `document.activeElement`
 * is typed `Element | null`. Narrow it without an `as` cast at every call.
 */
function asNodeFor(el: Element | null): Node {
	return el as unknown as Node;
}
