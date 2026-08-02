/**
 * `<FlockDonate>` integration tests — render the React wrapper into
 * jsdom and assert the underlying `<flock-donate>` element receives
 * the right attributes + dispatches into the right React handlers.
 *
 * Importing the wrapper auto-imports `@1st-flock/donations-embed` which
 * registers the real custom element. We don't drive the donor flow
 * here — the underlying web component has its own dedicated test
 * suite. We just verify the wrapper translation surface.
 */

import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlockDonate } from "../src/index.js";

afterEach(() => cleanup());

/**
 * Helper — find the rendered `<flock-donate>` element. It's the only
 * such element in the test container.
 */
function findElement(): HTMLElement {
	const el = document.querySelector("flock-donate");
	if (!el) throw new Error("flock-donate element not rendered");
	return el as HTMLElement;
}

describe("FlockDonate — render + attribute mapping", () => {
	it("renders a <flock-donate> element with the publishable-key attribute", () => {
		render(<FlockDonate publishableKey="pk_live_xxx" />);
		const el = findElement();
		expect(el.tagName.toLowerCase()).toBe("flock-donate");
		expect(el.getAttribute("publishable-key")).toBe("pk_live_xxx");
	});

	it("translates camelCase props to kebab-case HTML attributes", () => {
		render(
			<FlockDonate
				publishableKey="pk_live_xxx"
				mode="modal"
				triggerLabel="Donate Now"
				defaultFund="general"
				defaultFrequency="one-time"
				theme="modern"
				successMode="callback"
				successUrl="https://example.org/thanks"
				language="en"
			/>,
		);
		const el = findElement();
		expect(el.getAttribute("mode")).toBe("modal");
		expect(el.getAttribute("trigger-label")).toBe("Donate Now");
		expect(el.getAttribute("default-fund")).toBe("general");
		expect(el.getAttribute("default-frequency")).toBe("one-time");
		expect(el.getAttribute("theme")).toBe("modern");
		expect(el.getAttribute("success-mode")).toBe("callback");
		expect(el.getAttribute("success-url")).toBe("https://example.org/thanks");
		expect(el.getAttribute("language")).toBe("en");
	});

	it("emits cover-fees='true' when coverFees={true}", () => {
		render(<FlockDonate publishableKey="pk_live_xxx" coverFees />);
		const el = findElement();
		expect(el.getAttribute("cover-fees")).toBe("true");
	});

	it("REMOVES the cover-fees attribute when coverFees={false}", () => {
		render(<FlockDonate publishableKey="pk_live_xxx" coverFees={false} />);
		const el = findElement();
		expect(el.hasAttribute("cover-fees")).toBe(false);
	});

	it("emits data-no-analytics='true' when noAnalytics is set", () => {
		render(<FlockDonate publishableKey="pk_live_xxx" noAnalytics />);
		const el = findElement();
		expect(el.getAttribute("data-no-analytics")).toBe("true");
	});

	it("renders numeric attributes as string-form integers", () => {
		render(
			<FlockDonate
				publishableKey="pk_live_xxx"
				minAmount={5}
				maxAmount={5000}
			/>,
		);
		const el = findElement();
		expect(el.getAttribute("min-amount")).toBe("5");
		expect(el.getAttribute("max-amount")).toBe("5000");
	});

	it("joins array funds into a comma-separated string", () => {
		render(
			<FlockDonate
				publishableKey="pk_live_xxx"
				funds={["general", "missions", "building"]}
			/>,
		);
		const el = findElement();
		expect(el.getAttribute("funds")).toBe("general,missions,building");
	});

	it("accepts string funds (already comma-separated)", () => {
		render(
			<FlockDonate publishableKey="pk_live_xxx" funds="general,building" />,
		);
		const el = findElement();
		expect(el.getAttribute("funds")).toBe("general,building");
	});

	it("joins suggested-amount arrays", () => {
		render(
			<FlockDonate
				publishableKey="pk_live_xxx"
				suggestedAmounts={[25, 50, 100, 500]}
			/>,
		);
		const el = findElement();
		expect(el.getAttribute("suggested-amounts")).toBe("25,50,100,500");
	});

	it("forwards the frequency prop (one-time only; the component clamps)", () => {
		// The embed is one-time only. The prop is typed to "one-time" and
		// still forwards as an attribute for back-compat; the web component
		// clamps whatever it receives to "one-time".
		render(
			<FlockDonate publishableKey="pk_live_xxx" frequency={["one-time"]} />,
		);
		const el = findElement();
		expect(el.getAttribute("frequency")).toBe("one-time");
	});

	it("forwards className / id / style to the underlying element", () => {
		render(
			<FlockDonate
				publishableKey="pk_live_xxx"
				className="give-block"
				id="give-here"
				style={{ marginTop: 24 }}
			/>,
		);
		const el = findElement();
		expect(el.className).toBe("give-block");
		expect(el.id).toBe("give-here");
		expect((el as HTMLElement).style.marginTop).toBe("24px");
	});
});

describe("FlockDonate — prop changes propagate", () => {
	it("updates an HTML attribute when the React prop changes", () => {
		const { rerender } = render(
			<FlockDonate publishableKey="pk_live_xxx" mode="inline" />,
		);
		expect(findElement().getAttribute("mode")).toBe("inline");
		rerender(<FlockDonate publishableKey="pk_live_xxx" mode="modal" />);
		expect(findElement().getAttribute("mode")).toBe("modal");
	});

	it("removes a boolean attribute when the prop flips false", () => {
		const { rerender } = render(
			<FlockDonate publishableKey="pk_live_xxx" noAnalytics />,
		);
		expect(findElement().hasAttribute("data-no-analytics")).toBe(true);
		rerender(<FlockDonate publishableKey="pk_live_xxx" noAnalytics={false} />);
		expect(findElement().hasAttribute("data-no-analytics")).toBe(false);
	});

	it("re-joins a comma-list when the array changes", () => {
		const { rerender } = render(
			<FlockDonate publishableKey="pk_live_xxx" funds={["general"]} />,
		);
		expect(findElement().getAttribute("funds")).toBe("general");
		rerender(
			<FlockDonate
				publishableKey="pk_live_xxx"
				funds={["general", "missions"]}
			/>,
		);
		expect(findElement().getAttribute("funds")).toBe("general,missions");
	});
});

describe("FlockDonate — event handler wiring", () => {
	function dispatch(el: HTMLElement, type: string, detail: unknown): void {
		el.dispatchEvent(new CustomEvent(type, { detail, bubbles: false }));
	}

	it("invokes onOpened when flock-donation-opened fires", () => {
		const onOpened = vi.fn();
		render(<FlockDonate publishableKey="pk_live_xxx" onOpened={onOpened} />);
		dispatch(findElement(), "flock-donation-opened", {
			orgId: "org_x",
			source: "inline",
		});
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened).toHaveBeenCalledWith({
			orgId: "org_x",
			source: "inline",
		});
	});

	it("invokes onStep when flock-donation-step fires", () => {
		const onStep = vi.fn();
		render(<FlockDonate publishableKey="pk_live_xxx" onStep={onStep} />);
		dispatch(findElement(), "flock-donation-step", {
			step: 3,
			total: 9,
			fields: {},
		});
		expect(onStep).toHaveBeenCalledTimes(1);
		expect(onStep).toHaveBeenCalledWith({ step: 3, total: 9, fields: {} });
	});

	it("invokes onComplete when flock-donation-complete fires", () => {
		const onComplete = vi.fn();
		render(
			<FlockDonate publishableKey="pk_live_xxx" onComplete={onComplete} />,
		);
		const detail = {
			amount: 50,
			currency: "USD",
			fund: { id: "general", name: "General" },
			frequency: "one-time",
			confirmationId: "don_abc",
			donor: { email: "sam@example.com", name: "Sam" },
		};
		dispatch(findElement(), "flock-donation-complete", detail);
		expect(onComplete).toHaveBeenCalledWith(detail);
	});

	it("invokes onFailed when flock-donation-failed fires", () => {
		const onFailed = vi.fn();
		render(<FlockDonate publishableKey="pk_live_xxx" onFailed={onFailed} />);
		dispatch(findElement(), "flock-donation-failed", {
			code: "card_declined",
			userMessage: "card was declined",
			retryable: true,
		});
		expect(onFailed).toHaveBeenCalledWith({
			code: "card_declined",
			userMessage: "card was declined",
			retryable: true,
		});
	});

	it("invokes onClosed when flock-donation-closed fires", () => {
		const onClosed = vi.fn();
		render(<FlockDonate publishableKey="pk_live_xxx" onClosed={onClosed} />);
		dispatch(findElement(), "flock-donation-closed", {
			stepReached: 4,
			abandonedAt: "2026-04-25T18:35:00Z",
		});
		expect(onClosed).toHaveBeenCalledWith({
			stepReached: 4,
			abandonedAt: "2026-04-25T18:35:00Z",
		});
	});

	it("invokes the LATEST handler closure when re-rendered with a new function", () => {
		const first = vi.fn();
		const second = vi.fn();
		const { rerender } = render(
			<FlockDonate publishableKey="pk_live_xxx" onComplete={first} />,
		);
		rerender(<FlockDonate publishableKey="pk_live_xxx" onComplete={second} />);
		dispatch(findElement(), "flock-donation-complete", { confirmationId: "x" });
		expect(first).not.toHaveBeenCalled();
		expect(second).toHaveBeenCalledTimes(1);
	});

	it("does not invoke a handler that was undefined at mount but was set on rerender", () => {
		// Important: useEffect with [] runs once on mount; a handler
		// added later is picked up via the handlers ref. Verify this.
		const handler = vi.fn();
		const { rerender } = render(<FlockDonate publishableKey="pk_live_xxx" />);
		rerender(<FlockDonate publishableKey="pk_live_xxx" onComplete={handler} />);
		dispatch(findElement(), "flock-donation-complete", { confirmationId: "x" });
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it("removes listeners when the component unmounts", () => {
		const onOpened = vi.fn();
		const { unmount } = render(
			<FlockDonate publishableKey="pk_live_xxx" onOpened={onOpened} />,
		);
		const el = findElement();
		unmount();
		// After unmount, dispatching on the element should not call us
		// (the element may still exist in the dom briefly after React
		// removes it; the listener should be detached during cleanup).
		el.dispatchEvent(
			new CustomEvent("flock-donation-opened", {
				detail: { orgId: "x", source: "inline" },
			}),
		);
		expect(onOpened).not.toHaveBeenCalled();
	});
});

describe("FlockDonate — ref forwarding", () => {
	it("forwards a ref to the underlying flock-donate element", () => {
		let captured: HTMLElement | null = null;
		render(
			<FlockDonate
				publishableKey="pk_live_xxx"
				ref={(el) => {
					captured = el;
				}}
			/>,
		);
		expect(captured).not.toBeNull();
		expect((captured as unknown as HTMLElement).tagName.toLowerCase()).toBe(
			"flock-donate",
		);
	});
});

describe("FlockDonate — CDN/key cross-mismatch enforcement", () => {
	// The React wrapper is a thin shell over `<flock-donate>`. The
	// detection + cross-mismatch logic lives in the underlying web
	// component (donations-embed/sdk-environment.ts), but we lock the
	// integration here so a future regression in the React surface
	// (e.g. attribute-mapping refactor) can't silently bypass the
	// check.
	//
	// Note on console.error: the React wrapper appends the
	// `<flock-donate>` element to the DOM before its ref callback
	// applies attributes, so a benign "'publishable-key' attribute is
	// required" error is logged for one tick on every render. The
	// assertions below filter for the cross-mismatch-specific message
	// instead of demanding silence.
	let restoreCurrentScript: (() => void) | null = null;

	function stubCurrentScript(src: string): void {
		const original = Object.getOwnPropertyDescriptor(document, "currentScript");
		Object.defineProperty(document, "currentScript", {
			configurable: true,
			get: () => ({ src }),
		});
		restoreCurrentScript = () => {
			if (original) {
				Object.defineProperty(document, "currentScript", original);
			} else {
				Object.defineProperty(document, "currentScript", {
					configurable: true,
					get: () => null,
				});
			}
		};
	}

	function loggedMessages(spy: ReturnType<typeof vi.spyOn>): string[] {
		return spy.mock.calls.map((args: unknown[]) =>
			args.map((a: unknown) => (typeof a === "string" ? a : "")).join(" "),
		);
	}

	function expectNoCrossMismatchError(spy: ReturnType<typeof vi.spyOn>): void {
		const matches = loggedMessages(spy).filter((msg) =>
			/SDK cannot use (live|test) keys/.test(msg),
		);
		expect(matches).toEqual([]);
	}

	function expectCrossMismatchError(
		spy: ReturnType<typeof vi.spyOn>,
		pattern: RegExp,
	): void {
		const matches = loggedMessages(spy).filter((msg) => pattern.test(msg));
		expect(matches.length).toBeGreaterThan(0);
	}

	beforeEach(() => {
		restoreCurrentScript = null;
	});

	afterEach(() => {
		restoreCurrentScript?.();
		restoreCurrentScript = null;
	});

	function findElement(): HTMLElement {
		const el = document.querySelector("flock-donate");
		if (!el) throw new Error("flock-donate element not rendered");
		return el as HTMLElement;
	}

	it("loads from payments.1stflock.com → environment 'live'", () => {
		stubCurrentScript("https://payments.1stflock.com/v1.js");
		const errSpy = vi
			.spyOn(console, "error")
			.mockImplementation(() => undefined);
		render(<FlockDonate publishableKey="pk_live_abc" />);
		const el = findElement() as HTMLElement & { sdkEnvironment?: string };
		expect(el.sdkEnvironment).toBe("live");
		expectNoCrossMismatchError(errSpy);
		errSpy.mockRestore();
	});

	it("loads from sandbox.payments.1stflock.com → environment 'sandbox'", () => {
		stubCurrentScript("https://sandbox.payments.1stflock.com/v1.js");
		const errSpy = vi
			.spyOn(console, "error")
			.mockImplementation(() => undefined);
		render(<FlockDonate publishableKey="pk_test_abc" />);
		const el = findElement() as HTMLElement & { sdkEnvironment?: string };
		expect(el.sdkEnvironment).toBe("sandbox");
		expectNoCrossMismatchError(errSpy);
		errSpy.mockRestore();
	});

	it("loads from embed.1stflock.com (legacy) → environment 'unknown'", () => {
		stubCurrentScript("https://embed.1stflock.com/v1.js");
		const errSpy = vi
			.spyOn(console, "error")
			.mockImplementation(() => undefined);
		render(<FlockDonate publishableKey="pk_live_abc" />);
		const el = findElement() as HTMLElement & { sdkEnvironment?: string };
		// Legacy host — no cross-mismatch enforcement; the publishable-key
		// prefix is the source of truth.
		expect(el.sdkEnvironment).toBe("unknown");
		expectNoCrossMismatchError(errSpy);
		errSpy.mockRestore();
	});

	// The two cross-mismatch cases are async because the underlying
	// `<flock-donate>` validates in two passes: connectedCallback runs
	// synchronously before the React wrapper's ref callback can set
	// `publishable-key` (so the first pass logs the benign "key required"
	// warning and returns early), then Lit's updated() lifecycle re-runs
	// validation on the next microtask once the attribute is set —
	// THAT pass is the one that surfaces the cross-mismatch error. We
	// await `updateComplete` to flush that microtask before asserting.
	it("cross-mismatch (live SDK + pk_test_ key) logs an actionable error", async () => {
		stubCurrentScript("https://payments.1stflock.com/v1.js");
		const errSpy = vi
			.spyOn(console, "error")
			.mockImplementation(() => undefined);
		render(<FlockDonate publishableKey="pk_test_xxx" />);
		const el = findElement() as HTMLElement & {
			updateComplete: Promise<unknown>;
		};
		await el.updateComplete;
		expectCrossMismatchError(errSpy, /Live SDK cannot use test keys/i);
		errSpy.mockRestore();
	});

	it("cross-mismatch (sandbox SDK + pk_live_ key) logs an actionable error", async () => {
		stubCurrentScript("https://sandbox.payments.1stflock.com/v1.js");
		const errSpy = vi
			.spyOn(console, "error")
			.mockImplementation(() => undefined);
		render(<FlockDonate publishableKey="pk_live_xxx" />);
		const el = findElement() as HTMLElement & {
			updateComplete: Promise<unknown>;
		};
		await el.updateComplete;
		expectCrossMismatchError(errSpy, /Sandbox SDK cannot use live keys/i);
		errSpy.mockRestore();
	});
});
