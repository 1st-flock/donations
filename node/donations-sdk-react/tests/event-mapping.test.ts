/**
 * Event-mapping unit tests — pure-function coverage of the
 * `attachEventHandlers` / `detachEventHandlers` pair.
 */

import { describe, expect, it, vi } from "vitest";
import {
	attachEventHandlers,
	detachEventHandlers,
	EVENT_MAPPINGS,
} from "../src/event-mapping.js";

function makeElement(): HTMLElement {
	return document.createElement("div");
}

describe("EVENT_MAPPINGS — taxonomy", () => {
	it("declares exactly 5 event handler props", () => {
		expect(Object.keys(EVENT_MAPPINGS).length).toBe(5);
	});

	it("maps each on* prop to a flock-donation-* event name", () => {
		expect(EVENT_MAPPINGS.onOpened).toBe("flock-donation-opened");
		expect(EVENT_MAPPINGS.onStep).toBe("flock-donation-step");
		expect(EVENT_MAPPINGS.onComplete).toBe("flock-donation-complete");
		expect(EVENT_MAPPINGS.onFailed).toBe("flock-donation-failed");
		expect(EVENT_MAPPINGS.onClosed).toBe("flock-donation-closed");
	});
});

describe("attachEventHandlers — listener wiring", () => {
	it("registers a listener for each supplied handler", () => {
		const el = makeElement();
		const onOpened = vi.fn();
		const onStep = vi.fn();
		const registry = attachEventHandlers(el, { onOpened, onStep });
		expect(registry.size).toBe(2);
	});

	it("skips handlers that are undefined", () => {
		const el = makeElement();
		const onOpened = vi.fn();
		const registry = attachEventHandlers(el, { onOpened });
		expect(registry.size).toBe(1);
		expect(registry.has("flock-donation-opened")).toBe(true);
		expect(registry.has("flock-donation-step")).toBe(false);
	});

	it("returns an empty registry when no handlers supplied", () => {
		const el = makeElement();
		const registry = attachEventHandlers(el, {});
		expect(registry.size).toBe(0);
	});

	it("forwards the CustomEvent.detail to the matching handler", () => {
		const el = makeElement();
		const onComplete = vi.fn();
		attachEventHandlers(el, { onComplete });
		const detail = {
			amount: 50,
			currency: "USD",
			fund: { id: "general", name: "General" },
			frequency: "one-time",
			confirmationId: "don_abc",
			donor: { email: "sam@example.com", name: "Sam" },
		};
		el.dispatchEvent(new CustomEvent("flock-donation-complete", { detail }));
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect(onComplete).toHaveBeenCalledWith(detail);
	});

	it("dispatches each event to the right handler (no cross-talk)", () => {
		const el = makeElement();
		const onOpened = vi.fn();
		const onClosed = vi.fn();
		attachEventHandlers(el, { onOpened, onClosed });
		el.dispatchEvent(
			new CustomEvent("flock-donation-opened", {
				detail: { orgId: "org_x", source: "modal" },
			}),
		);
		el.dispatchEvent(
			new CustomEvent("flock-donation-closed", {
				detail: { stepReached: 3, abandonedAt: "now" },
			}),
		);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onClosed).toHaveBeenCalledTimes(1);
	});
});

describe("detachEventHandlers — cleanup", () => {
	it("removes every listener from the element", () => {
		const el = makeElement();
		const onOpened = vi.fn();
		const registry = attachEventHandlers(el, { onOpened });
		detachEventHandlers(el, registry);
		el.dispatchEvent(
			new CustomEvent("flock-donation-opened", {
				detail: { orgId: "x", source: "inline" },
			}),
		);
		expect(onOpened).not.toHaveBeenCalled();
		expect(registry.size).toBe(0);
	});

	it("is safe to call with an empty registry", () => {
		const el = makeElement();
		const registry = attachEventHandlers(el, {});
		expect(() => detachEventHandlers(el, registry)).not.toThrow();
	});

	it("clears the registry", () => {
		const el = makeElement();
		const registry = attachEventHandlers(el, { onOpened: () => undefined });
		expect(registry.size).toBe(1);
		detachEventHandlers(el, registry);
		expect(registry.size).toBe(0);
	});
});
