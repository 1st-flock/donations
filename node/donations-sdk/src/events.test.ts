import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { processorBrandWords } from "../tests/processor-brands";
import { emitDonationEvent } from "./events.js";

describe("emitDonationEvent", () => {
	let host: HTMLElement;
	let hostListenerCalls: CustomEvent[];
	let windowListenerCalls: CustomEvent[];

	function captureWindow(type: string): (e: Event) => void {
		const fn = (e: Event): void => {
			windowListenerCalls.push(e as CustomEvent);
		};
		window.addEventListener(type, fn);
		return fn;
	}

	beforeEach(() => {
		host = document.createElement("div");
		document.body.appendChild(host);
		hostListenerCalls = [];
		windowListenerCalls = [];
	});

	afterEach(() => {
		host.remove();
	});

	it("dispatches the event on the host element", () => {
		host.addEventListener("flock-donation-opened", (e) => {
			hostListenerCalls.push(e as CustomEvent);
		});
		emitDonationEvent(host, "flock-donation-opened", {
			orgId: "org-1",
			source: "inline",
		});
		expect(hostListenerCalls).toHaveLength(1);
		expect(hostListenerCalls[0]?.detail).toEqual({
			orgId: "org-1",
			source: "inline",
		});
	});

	it("the event reaches window-level listeners (composed bubbling)", () => {
		const fn = captureWindow("flock-donation-opened");
		try {
			emitDonationEvent(host, "flock-donation-opened", {
				orgId: "org-1",
				source: "modal",
			});
			// The event bubbles from host → document → window so analytics
			// platforms listening at the window level catch it without us
			// double-dispatching (which would inflate funnel counts).
			expect(windowListenerCalls).toHaveLength(1);
		} finally {
			window.removeEventListener("flock-donation-opened", fn);
		}
	});

	it("does NOT double-dispatch (single event reaches both host and window)", () => {
		const hostCalls: CustomEvent[] = [];
		host.addEventListener("flock-donation-opened", (e) =>
			hostCalls.push(e as CustomEvent),
		);
		const fn = captureWindow("flock-donation-opened");
		try {
			emitDonationEvent(host, "flock-donation-opened", {
				orgId: "org-1",
				source: "inline",
			});
			expect(hostCalls).toHaveLength(1);
			expect(windowListenerCalls).toHaveLength(1);
		} finally {
			window.removeEventListener("flock-donation-opened", fn);
		}
	});

	it("host event bubbles and is composed (escapes shadow DOM)", () => {
		const events: CustomEvent[] = [];
		host.addEventListener("flock-donation-step", (e) => {
			events.push(e as CustomEvent);
		});
		emitDonationEvent(host, "flock-donation-step", {
			step: 0,
			total: 9,
			fields: {},
		});
		const e = events[0];
		expect(e?.bubbles).toBe(true);
		expect(e?.composed).toBe(true);
	});

	it("suppresses dispatch when host has data-no-analytics", () => {
		host.setAttribute("data-no-analytics", "");
		host.addEventListener("flock-donation-opened", (e) => {
			hostListenerCalls.push(e as CustomEvent);
		});
		const fn = captureWindow("flock-donation-opened");
		try {
			emitDonationEvent(host, "flock-donation-opened", {
				orgId: "org-1",
				source: "inline",
			});
			expect(hostListenerCalls).toHaveLength(0);
			expect(windowListenerCalls).toHaveLength(0);
		} finally {
			window.removeEventListener("flock-donation-opened", fn);
		}
	});

	it("suppresses dispatch when data-no-analytics='false' is also treated as opt-out (presence-based)", () => {
		// Spec convention is "presence implies opt-out" — even a literal
		// "false" string should opt out (matches looseBooleanConverter).
		host.setAttribute("data-no-analytics", "false");
		host.addEventListener("flock-donation-opened", (e) => {
			hostListenerCalls.push(e as CustomEvent);
		});
		emitDonationEvent(host, "flock-donation-opened", {
			orgId: "org-1",
			source: "inline",
		});
		// The HTML attribute is *present* — opt-out is in effect.
		expect(hostListenerCalls).toHaveLength(0);
	});

	it("supports all 5 spec event types", () => {
		const types = [
			"flock-donation-opened",
			"flock-donation-step",
			"flock-donation-complete",
			"flock-donation-failed",
			"flock-donation-closed",
		] as const;
		const heard: string[] = [];
		for (const t of types) {
			host.addEventListener(t, () => {
				heard.push(t);
			});
		}
		emitDonationEvent(host, "flock-donation-opened", {
			orgId: "org-1",
			source: "inline",
		});
		emitDonationEvent(host, "flock-donation-step", {
			step: 0,
			total: 9,
			fields: {},
		});
		emitDonationEvent(host, "flock-donation-complete", {
			amount: 25,
			currency: "USD",
			fund: { id: "f1", name: "General" },
			frequency: "one-time",
			confirmationId: "don_x",
			donor: { email: "x@y.com", name: "Test" },
		});
		emitDonationEvent(host, "flock-donation-failed", {
			code: "card_declined",
			userMessage: "Declined",
			retryable: true,
		});
		emitDonationEvent(host, "flock-donation-closed", {
			stepReached: 4,
			abandonedAt: new Date().toISOString(),
		});
		expect(heard).toEqual([
			"flock-donation-opened",
			"flock-donation-step",
			"flock-donation-complete",
			"flock-donation-failed",
			"flock-donation-closed",
		]);
	});

	it("the event detail is forwarded verbatim", () => {
		const events: CustomEvent[] = [];
		host.addEventListener("flock-donation-complete", (e) => {
			events.push(e as CustomEvent);
		});
		const detail = {
			amount: 25,
			currency: "USD",
			fund: { id: "f1", name: "General" },
			frequency: "one-time",
			confirmationId: "don_xyz",
			donor: { email: "ada@ex.com", name: "Ada Lovelace" },
		};
		emitDonationEvent(host, "flock-donation-complete", detail);
		expect(events[0]?.detail).toEqual(detail);
	});

	it("a throwing host listener does not propagate out of the helper", () => {
		// A flaky listener attached by the host page must not crash the
		// donor flow. The helper swallows the throw silently — keeping the
		// embed silent on the host page console (no vendor-named noise).
		host.addEventListener("flock-donation-failed", () => {
			throw new Error("oops");
		});
		expect(() => {
			emitDonationEvent(host, "flock-donation-failed", {
				code: "x",
				userMessage: "y",
				retryable: false,
			});
		}).not.toThrow();
	});

	it("event detail does NOT contain vendor names", () => {
		// Sanity check: the helper itself doesn't synthesize vendor strings.
		const events: CustomEvent[] = [];
		host.addEventListener("flock-donation-failed", (e) => {
			events.push(e as CustomEvent);
		});
		emitDonationEvent(host, "flock-donation-failed", {
			code: "card_declined",
			userMessage: "Your card was declined.",
			retryable: true,
		});
		const json = JSON.stringify(events[0]?.detail);
		expect(processorBrandWords(json)).toEqual([]);
		expect(json).not.toMatch(/\bPlaid\b/i);
	});
});
