import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlockDonate } from "./flock-donate";
import { FlockDonatePortal } from "./render-modes/portal";

/** Wait for any pending portal element to fully upgrade and finish first render. */
async function waitForPortal(): Promise<FlockDonatePortal | null> {
	const portal = document.body.querySelector(
		"flock-donate-portal",
	) as FlockDonatePortal | null;
	if (portal && "updateComplete" in portal) {
		await portal.updateComplete;
	}
	return portal;
}

async function mount(
	attrs: Record<string, string> = {
		"publishable-key": "pk_test_abc123",
	},
): Promise<FlockDonate> {
	const el = document.createElement("flock-donate") as FlockDonate;
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	document.body.appendChild(el);
	await el.updateComplete;
	return el;
}

function cleanupAll(): void {
	for (const e of document.body.querySelectorAll("flock-donate")) e.remove();
	for (const e of document.body.querySelectorAll("flock-donate-portal"))
		e.remove();
}

describe("<flock-donate> — registration & defaults", () => {
	beforeEach(() => cleanupAll());
	afterEach(() => cleanupAll());

	it("registers the custom element", () => {
		expect(customElements.get("flock-donate")).toBeDefined();
	});

	it("instantiates as FlockDonate", async () => {
		const el = await mount();
		expect(el).toBeInstanceOf(FlockDonate);
	});

	it("uses Shadow DOM", async () => {
		const el = await mount();
		expect(el.shadowRoot).not.toBeNull();
	});

	it("declares all 17 attributes with the correct defaults", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc" });
		// publishable-key
		expect(el.publishableKey).toBe("pk_test_abc");
		// mode
		expect(el.mode).toBe("inline");
		// trigger-label
		expect(el.triggerLabel).toBe("Give");
		// funds (null = show all org funds)
		expect(el.funds).toBeNull();
		// default-fund
		expect(el.defaultFund).toBeNull();
		// frequency
		expect(el.frequency).toBe("one-time,weekly,monthly,annual");
		// default-frequency
		expect(el.defaultFrequency).toBe("one-time");
		// cover-fees
		expect(el.coverFees).toBe(true);
		// recurring
		expect(el.recurring).toBe(true);
		// theme
		expect(el.theme).toBe("modern");
		// success-mode
		expect(el.successMode).toBe("inline");
		// success-url
		expect(el.successUrl).toBeNull();
		// suggested-amounts
		expect(el.suggestedAmounts).toBeNull();
		// min-amount
		expect(el.minAmount).toBe(1);
		// max-amount
		expect(el.maxAmount).toBeNull();
		// language
		expect(el.language).toBe("en");
		// data-no-analytics
		expect(el.dataNoAnalytics).toBe(false);
	});
});

describe("<flock-donate> — attribute parsing", () => {
	beforeEach(() => cleanupAll());
	afterEach(() => cleanupAll());

	it("parses comma-list attributes verbatim", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			funds: "general,building,missions",
			"suggested-amounts": "10,25,50,100",
		});
		expect(el.funds).toBe("general,building,missions");
		expect(el.suggestedAmounts).toBe("10,25,50,100");
	});

	it("treats an explicit empty `funds` attr as 'hide picker'", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc", funds: "" });
		expect(el.funds).toBe("");
	});

	it("parses min-amount / max-amount as numbers", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			"min-amount": "5",
			"max-amount": "10000",
		});
		expect(el.minAmount).toBe(5);
		expect(el.maxAmount).toBe(10000);
	});

	it("accepts boolean attrs as presence", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc" });
		// cover-fees was not set in attrs but defaults to true; presence
		// converter returns false when absent. We rely on the property default.
		expect(el.coverFees).toBe(true);
	});

	it("treats cover-fees='false' as false (spec-defined string literal)", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			"cover-fees": "false",
		});
		expect(el.coverFees).toBe(false);
	});

	it("treats recurring='false' as false", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			recurring: "false",
		});
		expect(el.recurring).toBe(false);
	});

	it("treats data-no-analytics presence as true", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			"data-no-analytics": "",
		});
		expect(el.dataNoAnalytics).toBe(true);
	});

	it("language defaults to en when not set", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc" });
		expect(el.language).toBe("en");
	});
});

describe("<flock-donate> — publishable-key validation", () => {
	beforeEach(() => cleanupAll());
	afterEach(() => cleanupAll());

	it("logs an error when publishable-key is missing", async () => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = document.createElement("flock-donate") as FlockDonate;
		document.body.appendChild(el);
		await el.updateComplete;
		expect(spy).toHaveBeenCalledWith(
			expect.stringContaining("'publishable-key' attribute is required"),
		);
		spy.mockRestore();
	});

	it("logs an error when publishable-key is malformed", async () => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		await mount({ "publishable-key": "garbage" });
		expect(spy).toHaveBeenCalledWith(
			expect.stringContaining("not a valid pk_(live|test)_… key"),
		);
		spy.mockRestore();
	});

	it("does NOT log when publishable-key is well-formed", async () => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		await mount({ "publishable-key": "pk_live_xyz789" });
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
	});

	it("re-validates on attribute change", async () => {
		const el = await mount({ "publishable-key": "pk_live_xyz" });
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		el.setAttribute("publishable-key", "broken");
		expect(spy).toHaveBeenCalled();
		spy.mockRestore();
	});
});

describe("<flock-donate> — CDN/key cross-mismatch enforcement", () => {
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

	beforeEach(() => {
		cleanupAll();
		restoreCurrentScript = null;
	});

	afterEach(() => {
		cleanupAll();
		restoreCurrentScript?.();
		restoreCurrentScript = null;
	});

	it("logs a sandbox-routing error when a live SDK gets a pk_test_ key", async () => {
		stubCurrentScript("https://payments.1stflock.com/v1.js");
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = await mount({ "publishable-key": "pk_test_xxx" });
		expect(spy).toHaveBeenCalledWith(
			expect.stringMatching(/Live SDK cannot use test keys/i),
		);
		expect(el.sdkEnvironment).toBe("live");
		spy.mockRestore();
	});

	it("logs a live-routing error when a sandbox SDK gets a pk_live_ key", async () => {
		stubCurrentScript("https://sandbox.payments.1stflock.com/v1.js");
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = await mount({ "publishable-key": "pk_live_xxx" });
		expect(spy).toHaveBeenCalledWith(
			expect.stringMatching(/Sandbox SDK cannot use live keys/i),
		);
		expect(el.sdkEnvironment).toBe("sandbox");
		spy.mockRestore();
	});

	it("does NOT enforce cross-mismatch when loaded from a non-CDN host", async () => {
		stubCurrentScript("http://localhost:5173/dist/index.iife.js");
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = await mount({ "publishable-key": "pk_live_xxx" });
		// Localhost dev — env is unknown, key prefix is the source of truth.
		expect(el.sdkEnvironment).toBe("unknown");
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
	});

	it("does NOT enforce cross-mismatch when loaded from the legacy embed host", async () => {
		stubCurrentScript("https://embed.1stflock.com/v1.js");
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = await mount({ "publishable-key": "pk_test_xxx" });
		expect(el.sdkEnvironment).toBe("unknown");
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
	});

	it("permits matching key + env (live CDN + pk_live_ key)", async () => {
		stubCurrentScript("https://payments.1stflock.com/v1.js");
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = await mount({ "publishable-key": "pk_live_xyz" });
		expect(el.sdkEnvironment).toBe("live");
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
	});

	it("permits matching key + env (sandbox CDN + pk_test_ key)", async () => {
		stubCurrentScript("https://sandbox.payments.1stflock.com/v1.js");
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = await mount({ "publishable-key": "pk_test_xyz" });
		expect(el.sdkEnvironment).toBe("sandbox");
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
	});
});

describe("<flock-donate> — render-mode dispatch", () => {
	beforeEach(() => cleanupAll());
	afterEach(() => cleanupAll());

	it("inline mode renders the placeholder content directly in the shadow root", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "inline",
		});
		const sr = el.shadowRoot;
		expect(
			sr?.querySelector('section[data-render-mode="inline"]'),
		).not.toBeNull();
		// No trigger button in inline mode.
		expect(sr?.querySelector(".flock-trigger")).toBeNull();
		// And no portal mounted.
		expect(document.body.querySelector("flock-donate-portal")).toBeNull();
	});

	it("modal mode renders only the trigger button", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "modal",
		});
		const sr = el.shadowRoot;
		expect(sr?.querySelector('div[data-render-mode="modal"]')).not.toBeNull();
		expect(sr?.querySelector(".flock-trigger")).not.toBeNull();
		// Trigger label is the default "Give".
		expect(sr?.querySelector(".flock-trigger")?.textContent?.trim()).toBe(
			"Give",
		);
		// No portal mounted yet.
		expect(document.body.querySelector("flock-donate-portal")).toBeNull();
	});

	it("trigger-label customizes the modal trigger text", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "modal",
			"trigger-label": "Donate $25",
		});
		expect(
			el.shadowRoot?.querySelector(".flock-trigger")?.textContent?.trim(),
		).toBe("Donate $25");
	});

	it("modal trigger click → portal mounted in document.body and opens", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "modal",
		});
		const trigger = el.shadowRoot?.querySelector(
			".flock-trigger",
		) as HTMLButtonElement;
		trigger.click();
		await el.updateComplete;
		const portal = (await waitForPortal()) as FlockDonatePortal;
		expect(portal).not.toBeNull();
		// Crucially: NOT inside the embed's shadow root.
		expect(el.shadowRoot?.querySelector("flock-donate-portal")).toBeNull();
		// And the portal owns its own Shadow DOM.
		expect(portal.shadowRoot).not.toBeNull();
		expect(portal.open).toBe(true);
		expect(portal.kind).toBe("modal");
		expect(el.portalOpen).toBe(true);
		// Portal is an actual upgraded FlockDonatePortal (not just an unknown element).
		expect(portal).toBeInstanceOf(FlockDonatePortal);
	});

	it("drawer mode renders only the trigger; click → portal opens with kind=drawer", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "drawer",
		});
		expect(
			el.shadowRoot?.querySelector('div[data-render-mode="drawer"]'),
		).not.toBeNull();
		const trigger = el.shadowRoot?.querySelector(
			".flock-trigger",
		) as HTMLButtonElement;
		trigger.click();
		await el.updateComplete;
		const portal = (await waitForPortal()) as FlockDonatePortal;
		expect(portal).not.toBeNull();
		expect(portal.kind).toBe("drawer");
	});

	it("drawer slides in from the right (right:0 + transition)", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "drawer",
		});
		(
			el.shadowRoot?.querySelector(".flock-trigger") as HTMLButtonElement
		).click();
		await el.updateComplete;
		const portal = (await waitForPortal()) as FlockDonatePortal;
		const surface = portal.shadowRoot?.querySelector(
			".drawer-surface",
		) as HTMLElement;
		expect(surface).not.toBeNull();
		// Verify the CSS rule includes a translateX transform — happy-dom
		// doesn't fully implement getComputedStyle for shadow CSS, so we
		// inspect the static stylesheet text instead. Lit normally adopts
		// the static styles via constructable stylesheet, so we fall back
		// to inspecting the class' declared styles when no <style> node
		// is rendered.
		const styleEl = portal.shadowRoot?.querySelector(
			"style",
		) as HTMLStyleElement | null;
		const styleText = `${styleEl?.textContent ?? ""} ${
			FlockDonatePortal.styles?.toString() ?? ""
		}`;
		expect(styleText).toContain("translateX(100%)");
		expect(styleText).toContain("translateX(0)");
		// Transitioned property is present.
		expect(styleText).toContain("transition");
	});

	it("Esc closes the modal portal", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "modal",
		});
		(
			el.shadowRoot?.querySelector(".flock-trigger") as HTMLButtonElement
		).click();
		await el.updateComplete;
		const portal = (await waitForPortal()) as FlockDonatePortal;
		document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		expect(portal.open).toBe(false);
		expect(el.portalOpen).toBe(false);
	});

	it("backdrop click closes the modal portal", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "modal",
		});
		(
			el.shadowRoot?.querySelector(".flock-trigger") as HTMLButtonElement
		).click();
		await el.updateComplete;
		const portal = (await waitForPortal()) as FlockDonatePortal;
		const backdrop = portal.shadowRoot?.querySelector(
			".backdrop",
		) as HTMLElement;
		backdrop.click();
		expect(portal.open).toBe(false);
	});

	it("modal/drawer portal can be reopened after close", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "modal",
		});
		const trigger = el.shadowRoot?.querySelector(
			".flock-trigger",
		) as HTMLButtonElement;
		trigger.click();
		await el.updateComplete;
		const portal = (await waitForPortal()) as FlockDonatePortal;
		portal.close();
		expect(portal.open).toBe(false);
		// Click again — the same portal element is reused.
		trigger.click();
		await el.updateComplete;
		await portal.updateComplete;
		expect(portal.open).toBe(true);
	});

	it("disconnecting <flock-donate> tears the portal down", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "modal",
		});
		(
			el.shadowRoot?.querySelector(".flock-trigger") as HTMLButtonElement
		).click();
		expect(document.body.querySelector("flock-donate-portal")).not.toBeNull();
		el.remove();
		expect(document.body.querySelector("flock-donate-portal")).toBeNull();
	});
});

describe("<flock-donate> — donor flow wiring (Plan 4C)", () => {
	beforeEach(() => cleanupAll());
	afterEach(() => cleanupAll());

	it("inline mode mounts the donor flow tree (provider + config-host + router)", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "inline",
		});
		const sr = el.shadowRoot;
		expect(sr?.querySelector("flock-donation-provider")).not.toBeNull();
		expect(sr?.querySelector("flock-donate-config-host")).not.toBeNull();
		expect(sr?.querySelector("flock-step-router")).not.toBeNull();
	});

	it("inline mode renders the AmountStep at currentStep=0", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "inline",
		});
		const sr = el.shadowRoot;
		// router renders into light DOM; the step element appears as a child
		// of <flock-step-router>
		const stepElement = sr?.querySelector("flock-step-amount");
		expect(stepElement).not.toBeNull();
	});

	it("inline mode router gets the provider reference for navigation", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "inline",
		});
		const router = el.shadowRoot?.querySelector(
			"flock-step-router",
		) as HTMLElement & { provider: unknown };
		expect(router.provider).not.toBeNull();
	});

	it("config-host receives the suggested-amounts attribute as cents", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			"suggested-amounts": "5,15,50",
		});
		const host = el.shadowRoot?.querySelector(
			"flock-donate-config-host",
		) as HTMLElement & {
			config: { suggestedAmountsCents: number[] };
		};
		expect(host.config.suggestedAmountsCents).toEqual([500, 1500, 5000]);
	});

	it("config-host receives min-amount / max-amount in cents", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			"min-amount": "10",
			"max-amount": "10000",
		});
		const host = el.shadowRoot?.querySelector(
			"flock-donate-config-host",
		) as HTMLElement & {
			config: { minAmountCents: number; maxAmountCents: number | null };
		};
		expect(host.config.minAmountCents).toBe(1000);
		expect(host.config.maxAmountCents).toBe(1000000);
	});

	it('config-host treats funds="" as empty array (explicit hide)', async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			funds: "",
		});
		const host = el.shadowRoot?.querySelector(
			"flock-donate-config-host",
		) as HTMLElement & { config: { funds: unknown[] | null } };
		expect(host.config.funds).toEqual([]);
	});

	it("config-host parses funds list to FlockFund records", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			funds: "general,building",
		});
		const host = el.shadowRoot?.querySelector(
			"flock-donate-config-host",
		) as HTMLElement & {
			config: { funds: { id: string; name: string }[] | null };
		};
		expect(host.config.funds).toEqual([
			{ id: "general", name: "General" },
			{ id: "building", name: "Building" },
		]);
	});

	it("config-host reflects cover-fees='false' as coverFeesEnabled=false", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			"cover-fees": "false",
		});
		const host = el.shadowRoot?.querySelector(
			"flock-donate-config-host",
		) as HTMLElement & { config: { coverFeesEnabled: boolean } };
		expect(host.config.coverFeesEnabled).toBe(false);
	});

	it("config-host reflects recurring='false' as recurringEnabled=false", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			recurring: "false",
		});
		const host = el.shadowRoot?.querySelector(
			"flock-donate-config-host",
		) as HTMLElement & { config: { recurringEnabled: boolean } };
		expect(host.config.recurringEnabled).toBe(false);
	});

	it("modal mode mounts the same donor flow tree inside the portal", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "modal",
		});
		const trigger = el.shadowRoot?.querySelector(
			".flock-trigger",
		) as HTMLButtonElement;
		trigger.click();
		await el.updateComplete;
		const portal = (await waitForPortal()) as FlockDonatePortal;
		expect(portal).not.toBeNull();
		// The provider + config-host + router are children of the portal,
		// projected through its <slot>.
		expect(portal.querySelector("flock-donation-provider")).not.toBeNull();
		expect(portal.querySelector("flock-donate-config-host")).not.toBeNull();
		expect(portal.querySelector("flock-step-router")).not.toBeNull();
		expect(portal.querySelector("flock-step-amount")).not.toBeNull();
	});

	it("drawer mode mounts the same donor flow tree inside the portal", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "drawer",
		});
		(
			el.shadowRoot?.querySelector(".flock-trigger") as HTMLButtonElement
		).click();
		await el.updateComplete;
		const portal = (await waitForPortal()) as FlockDonatePortal;
		expect(portal.querySelector("flock-step-amount")).not.toBeNull();
	});
});

describe("<flock-donate> — host event stream (Plan 4E)", () => {
	beforeEach(() => cleanupAll());
	afterEach(() => cleanupAll());

	it("dispatches flock-donation-opened on inline mount", async () => {
		const events: CustomEvent[] = [];
		const fn = (e: Event): void => {
			events.push(e as CustomEvent);
		};
		window.addEventListener("flock-donation-opened", fn);
		try {
			await mount({ "publishable-key": "pk_test_abc", mode: "inline" });
			expect(events.length).toBeGreaterThanOrEqual(1);
			expect(events[0]?.detail).toMatchObject({ source: "inline" });
		} finally {
			window.removeEventListener("flock-donation-opened", fn);
		}
	});

	it("dispatches flock-donation-opened ONCE even when re-rendered", async () => {
		const events: CustomEvent[] = [];
		const fn = (e: Event): void => {
			events.push(e as CustomEvent);
		};
		window.addEventListener("flock-donation-opened", fn);
		try {
			const el = await mount({
				"publishable-key": "pk_test_abc",
				mode: "inline",
			});
			el.setAttribute("theme", "minimal");
			await el.updateComplete;
			expect(events.length).toBe(1);
		} finally {
			window.removeEventListener("flock-donation-opened", fn);
		}
	});

	it("dispatches flock-donation-opened for modal mode only on trigger click", async () => {
		const events: CustomEvent[] = [];
		const fn = (e: Event): void => {
			events.push(e as CustomEvent);
		};
		window.addEventListener("flock-donation-opened", fn);
		try {
			const el = await mount({
				"publishable-key": "pk_test_abc",
				mode: "modal",
			});
			expect(events.length).toBe(0);
			(
				el.shadowRoot?.querySelector(".flock-trigger") as HTMLButtonElement
			).click();
			await el.updateComplete;
			expect(events.length).toBe(1);
			expect(events[0]?.detail.source).toBe("modal");
		} finally {
			window.removeEventListener("flock-donation-opened", fn);
		}
	});

	it("dispatches flock-donation-step when the donor advances steps", async () => {
		const events: CustomEvent[] = [];
		const fn = (e: Event): void => {
			events.push(e as CustomEvent);
		};
		window.addEventListener("flock-donation-step", fn);
		try {
			const el = await mount({
				"publishable-key": "pk_test_abc",
				mode: "inline",
			});
			const provider = el.shadowRoot?.querySelector(
				"flock-donation-provider",
			) as FlockDonate["_inlineProvider"];
			provider?.nextStep();
			await el.updateComplete;
			expect(events.length).toBeGreaterThanOrEqual(1);
			expect(events[0]?.detail.step).toBe(1);
			expect(events[0]?.detail.total).toBe(9);
		} finally {
			window.removeEventListener("flock-donation-step", fn);
		}
	});

	it("dispatches flock-donation-closed when the donor closes the modal without completing", async () => {
		const events: CustomEvent[] = [];
		const fn = (e: Event): void => {
			events.push(e as CustomEvent);
		};
		window.addEventListener("flock-donation-closed", fn);
		try {
			const el = await mount({
				"publishable-key": "pk_test_abc",
				mode: "modal",
			});
			(
				el.shadowRoot?.querySelector(".flock-trigger") as HTMLButtonElement
			).click();
			await el.updateComplete;
			const portal = (await waitForPortal()) as FlockDonatePortal;
			portal.close();
			expect(events.length).toBe(1);
			expect(events[0]?.detail.stepReached).toBe(0);
		} finally {
			window.removeEventListener("flock-donation-closed", fn);
		}
	});

	it("dispatches flock-donation-failed when status flips to failed", async () => {
		const events: CustomEvent[] = [];
		const fn = (e: Event): void => {
			events.push(e as CustomEvent);
		};
		window.addEventListener("flock-donation-failed", fn);
		try {
			const el = await mount({
				"publishable-key": "pk_test_abc",
				mode: "inline",
			});
			const provider = el.shadowRoot?.querySelector(
				"flock-donation-provider",
			) as FlockDonate["_inlineProvider"];
			provider?.setStatus("failed", {
				code: "card_declined",
				message: "Your card was declined.",
			});
			await el.updateComplete;
			expect(events.length).toBe(1);
			expect(events[0]?.detail.code).toBe("card_declined");
			expect(events[0]?.detail.userMessage).toBe("Your card was declined.");
		} finally {
			window.removeEventListener("flock-donation-failed", fn);
		}
	});

	it("does NOT dispatch flock-donation-closed when the donor reaches success", async () => {
		const events: CustomEvent[] = [];
		const fn = (e: Event): void => {
			events.push(e as CustomEvent);
		};
		window.addEventListener("flock-donation-closed", fn);
		try {
			const el = await mount({
				"publishable-key": "pk_test_abc",
				mode: "inline",
			});
			const provider = el.shadowRoot?.querySelector(
				"flock-donation-provider",
			) as FlockDonate["_inlineProvider"];
			// Simulate a completed donation.
			provider?.setConfirmationId("don_xyz");
			provider?.setStatus("succeeded");
			el.remove();
			expect(events.length).toBe(0);
		} finally {
			window.removeEventListener("flock-donation-closed", fn);
		}
	});

	it("data-no-analytics suppresses every dispatch", async () => {
		const events: CustomEvent[] = [];
		const types = [
			"flock-donation-opened",
			"flock-donation-step",
			"flock-donation-closed",
		] as const;
		const fns = types.map((t) => {
			const fn = (e: Event): void => {
				events.push(e as CustomEvent);
			};
			window.addEventListener(t, fn);
			return [t, fn] as const;
		});
		try {
			const el = await mount({
				"publishable-key": "pk_test_abc",
				mode: "inline",
				"data-no-analytics": "",
			});
			const provider = el.shadowRoot?.querySelector(
				"flock-donation-provider",
			) as FlockDonate["_inlineProvider"];
			provider?.nextStep();
			el.remove();
			expect(events.length).toBe(0);
		} finally {
			for (const [t, fn] of fns) {
				window.removeEventListener(t, fn);
			}
		}
	});
});

describe("<flock-donate> — backend wiring (Plan 4D)", () => {
	beforeEach(() => cleanupAll());
	afterEach(() => cleanupAll());

	it("constructs a backend client when the publishable key is valid", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc" });
		// The backend client is constructed in connectedCallback synchronously.
		expect(el.backendClient).not.toBeNull();
	});

	it("does NOT construct a backend client for an invalid key", async () => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		try {
			const el = await mount({ "publishable-key": "garbage" });
			expect(el.backendClient).toBeNull();
		} finally {
			spy.mockRestore();
		}
	});
});

describe("<flock-donate> — step wiring re-runs on currentStep transitions (v1.1-B5)", () => {
	beforeEach(() => cleanupAll());
	afterEach(() => cleanupAll());

	it("ConfirmationStep gets backendClient when donor advances via provider.goToStep", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "inline",
		});
		// Backend client is non-null (constructed synchronously).
		expect(el.backendClient).not.toBeNull();
		const provider = el.shadowRoot?.querySelector(
			"flock-donation-provider",
		) as HTMLElement & {
			goToStep(step: number): void;
		};
		// Advance directly through the provider — exactly the path the
		// "test bridge had to manually rewire" e2e workaround.
		provider.goToStep(7);
		// Yield twice: once for the provider's state-changed event +
		// router re-render, once for the queueMicrotask in our hook.
		await Promise.resolve();
		await Promise.resolve();
		await el.updateComplete;
		// Yield one more time so the queueMicrotask in the hook fires.
		await new Promise((r) => setTimeout(r, 0));
		const confirmation = el.shadowRoot?.querySelector(
			"flock-step-confirmation",
		) as HTMLElement & { client: unknown };
		expect(confirmation).not.toBeNull();
		// The wirer should have populated the client property without
		// the test having to set it manually.
		expect(confirmation.client).not.toBeNull();
		expect(confirmation.client).toBe(el.backendClient);
	});

	it("re-wires after multiple step transitions", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			mode: "inline",
		});
		const provider = el.shadowRoot?.querySelector(
			"flock-donation-provider",
		) as HTMLElement & {
			goToStep(step: number): void;
		};
		// Walk through several steps; each transition triggers re-wiring.
		provider.goToStep(2);
		await new Promise((r) => setTimeout(r, 0));
		provider.goToStep(7);
		await new Promise((r) => setTimeout(r, 0));
		await el.updateComplete;
		const confirmation = el.shadowRoot?.querySelector(
			"flock-step-confirmation",
		) as HTMLElement & { client: unknown };
		expect(confirmation?.client).toBe(el.backendClient);
	});
});

describe("<flock-donate> — theme application", () => {
	beforeEach(() => cleanupAll());
	afterEach(() => cleanupAll());

	it("injects a <style data-flock-theme> with the modern preset by default", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc" });
		const styleEl = el.shadowRoot?.querySelector(
			"style[data-flock-theme]",
		) as HTMLStyleElement | null;
		expect(styleEl).not.toBeNull();
		expect(styleEl?.textContent).toContain("--flock-primary");
		expect(styleEl?.textContent).toContain("#1e3a8a"); // modern preset primary
	});

	it("re-applies the theme when the theme attribute changes", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			theme: "modern",
		});
		const styleEl = el.shadowRoot?.querySelector(
			"style[data-flock-theme]",
		) as HTMLStyleElement;
		expect(styleEl.textContent).toContain("#1e3a8a");
		el.setAttribute("theme", "minimal");
		await el.updateComplete;
		expect(styleEl.textContent).toContain("#000000"); // minimal preset primary
	});

	it("does NOT pile up multiple <style> nodes on re-render", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc" });
		el.setAttribute("theme", "minimal");
		await el.updateComplete;
		el.setAttribute("theme", "classic");
		await el.updateComplete;
		const styles = el.shadowRoot?.querySelectorAll("style[data-flock-theme]");
		expect(styles?.length).toBe(1);
	});
});
