/**
 * v1.1-B accessibility improvements — Plan 4 Phase H acceptance tests.
 *
 * Covers the five sub-tasks shipped in v1.1-B:
 *   - B1: focus-trap in modal/drawer + restore focus on close
 *   - B2: aria-live announcements on step transitions
 *   - B3: inline error banner on confirmation step for failed status
 *   - B4: full provider.reset() wiring for "Make another gift"
 *   - B5: step wiring re-runs on currentStep transitions
 *
 * These tests run against the IIFE bundle so we exercise the same code
 * the host page would load via `<script src="…">`.
 */

import { expect, test } from "@playwright/test";
import { openPortal, openScenario, settle } from "./helpers.ts";

declare global {
	interface Window {
		// biome-ignore lint/suspicious/noExplicitAny: test-only bridge
		__flockTest: any;
		__flockEvents: Array<{ type: string; detail: unknown }>;
	}
}

// ---------------------------------------------------------------------------
// B1: Focus-trap in modal/drawer
// ---------------------------------------------------------------------------

test.describe("v1.1-B1: focus-trap in modal/drawer", () => {
	test("Esc closes modal AND restores focus to the trigger", async ({
		page,
	}) => {
		await openScenario(page, { mode: "modal", theme: "modern" });
		// Focus the trigger button explicitly so the restore is observable.
		await page.locator("flock-donate").evaluate((el) => {
			const trigger =
				el.shadowRoot?.querySelector<HTMLButtonElement>(".flock-trigger");
			trigger?.focus();
			trigger?.click();
		});
		await page.waitForSelector("flock-donate-portal[open]", {
			state: "attached",
		});
		await settle(page, 200);
		await page.keyboard.press("Escape");
		await settle(page, 200);
		// Focus should be back on the trigger inside the embed's shadow root.
		const focusedTriggerLabel = await page.evaluate(() => {
			const embed = document.querySelector("flock-donate");
			const trigger = embed?.shadowRoot?.querySelector(".flock-trigger");
			return (
				trigger?.contains(embed?.shadowRoot?.activeElement as Node | null) ||
				trigger === embed?.shadowRoot?.activeElement
			);
		});
		expect(focusedTriggerLabel).toBe(true);
	});

	test("backdrop click closes modal AND restores focus to trigger", async ({
		page,
	}) => {
		await openScenario(page, { mode: "modal", theme: "modern" });
		await page.locator("flock-donate").evaluate((el) => {
			const trigger =
				el.shadowRoot?.querySelector<HTMLButtonElement>(".flock-trigger");
			trigger?.focus();
			trigger?.click();
		});
		await page.waitForSelector("flock-donate-portal[open]", {
			state: "attached",
		});
		await settle(page, 200);
		// Click backdrop directly — the surface stops propagation, so a
		// click on the backdrop area triggers close.
		await page.evaluate(() => {
			const portal = document.querySelector("flock-donate-portal");
			const backdrop =
				portal?.shadowRoot?.querySelector<HTMLElement>(".backdrop");
			backdrop?.click();
		});
		await settle(page, 200);
		const focused = await page.evaluate(() => {
			const embed = document.querySelector("flock-donate");
			const trigger = embed?.shadowRoot?.querySelector(".flock-trigger");
			return trigger === embed?.shadowRoot?.activeElement;
		});
		expect(focused).toBe(true);
	});

	test("Tab inside open modal cycles within the surface (does not escape)", async ({
		page,
	}) => {
		await openScenario(page, { mode: "modal", theme: "modern" });
		await openPortal(page, "modal");
		await settle(page, 300);
		// Press Tab a few times. Focus should remain inside the portal
		// surface, NOT jump back to the embed's trigger button outside.
		for (let i = 0; i < 8; i++) {
			await page.keyboard.press("Tab");
		}
		const inPortal = await page.evaluate(() => {
			// The portal's surface contains the slot which holds the donor
			// flow. We verify the active element's path passes through the
			// portal somewhere (composed/shadow-aware traversal).
			const portal = document.querySelector("flock-donate-portal");
			if (!portal) return false;
			let el: Element | null = document.activeElement;
			while (el && el !== portal) {
				if (el === document.body || el === document.documentElement) {
					return false;
				}
				el = el.parentElement
					? el.parentElement
					: ((el.getRootNode() as ShadowRoot).host ?? null);
			}
			return el === portal;
		});
		expect(inPortal).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// B2: aria-live announcements
// ---------------------------------------------------------------------------

test.describe("v1.1-B2: aria-live announcements on step transitions", () => {
	test("router renders a polite aria-live status region", async ({ page }) => {
		await openScenario(page, { mode: "inline", theme: "modern" });
		await page.waitForFunction(
			() => window.__flockTest?.provider?.() !== undefined,
		);
		const region = await page.evaluate(() => {
			function find(root: ParentNode): Element | null {
				const direct = root.querySelector("[data-flock-step-announcer]");
				if (direct) return direct;
				const all = root.querySelectorAll("*");
				for (const node of Array.from(all)) {
					const sr = (node as HTMLElement).shadowRoot;
					if (sr) {
						const found = find(sr);
						if (found) return found;
					}
				}
				return null;
			}
			const el = find(document);
			if (!el) return null;
			return {
				role: el.getAttribute("role"),
				ariaLive: el.getAttribute("aria-live"),
				ariaAtomic: el.getAttribute("aria-atomic"),
			};
		});
		expect(region).toEqual({
			role: "status",
			ariaLive: "polite",
			ariaAtomic: "true",
		});
	});

	test("aria-live region announces step transitions", async ({ page }) => {
		await openScenario(page, { mode: "inline", theme: "modern" });
		await page.waitForFunction(
			() => window.__flockTest?.provider?.() !== undefined,
		);
		// Wait past the 100ms announce delay for the initial step.
		await settle(page, 200);
		const initial = await page.evaluate(() => {
			function find(root: ParentNode): Element | null {
				const direct = root.querySelector("[data-flock-step-announcer]");
				if (direct) return direct;
				const all = root.querySelectorAll("*");
				for (const node of Array.from(all)) {
					const sr = (node as HTMLElement).shadowRoot;
					if (sr) {
						const found = find(sr);
						if (found) return found;
					}
				}
				return null;
			}
			return find(document)?.textContent;
		});
		expect(initial).toContain("Step 1 of 9");
		expect(initial).toContain("Choose your gift amount");

		// Advance to step 5 (Donor info) and verify the region updates.
		await page.evaluate(() => {
			window.__flockTest.provider().goToStep(5);
		});
		await settle(page, 250);
		const updated = await page.evaluate(() => {
			function find(root: ParentNode): Element | null {
				const direct = root.querySelector("[data-flock-step-announcer]");
				if (direct) return direct;
				const all = root.querySelectorAll("*");
				for (const node of Array.from(all)) {
					const sr = (node as HTMLElement).shadowRoot;
					if (sr) {
						const found = find(sr);
						if (found) return found;
					}
				}
				return null;
			}
			return find(document)?.textContent;
		});
		expect(updated).toContain("Step 6 of 9");
		expect(updated).toContain("Tell us about you");
	});
});

// ---------------------------------------------------------------------------
// B3: Inline error banner on confirmation step
// ---------------------------------------------------------------------------

test.describe("v1.1-B3: inline error banner on ConfirmationStep", () => {
	test("renders error banner with retry + switch-method buttons on declined card", async ({
		page,
	}) => {
		await openScenario(page, {
			mode: "inline",
			theme: "modern",
			mockMode: "confirm_402",
		});
		await page.waitForFunction(
			() => window.__flockTest?.provider?.() !== undefined,
		);
		// Wait for backend init to complete so confirmation step has client.
		await page.waitForFunction(() => {
			const embed = document.querySelector("flock-donate") as unknown as {
				backendClient: unknown;
				embedConfig: unknown;
			} | null;
			return embed?.backendClient !== null && embed?.embedConfig !== null;
		});
		// Drive donor through the flow to step 7 (confirmation).
		await page.evaluate(() => {
			window.__flockTest.seedReady();
		});
		await page.waitForSelector(
			"flock-donate >> [data-flock-step='confirmation']",
			{ state: "attached" },
		);
		await settle(page, 200);
		// Click submit — the mock backend returns 402 card_declined.
		await page.locator("flock-donate").evaluate((el) => {
			const provider = el.shadowRoot?.querySelector("flock-donation-provider");
			const confirm = provider?.querySelector(
				"[data-flock-step='confirmation']",
			);
			const button = confirm?.shadowRoot?.querySelector<HTMLButtonElement>(
				"[data-testid='confirmation-submit']",
			);
			button?.click();
		});
		// Wait for the failed status to land and the banner to render.
		await page.waitForFunction(
			() => {
				const provider = document
					.querySelector("flock-donate")
					?.shadowRoot?.querySelector("flock-donation-provider");
				const confirm = provider?.querySelector(
					"[data-flock-step='confirmation']",
				);
				return (
					confirm?.shadowRoot?.querySelector(
						"[data-testid='confirmation-error-banner']",
					) !== null
				);
			},
			null,
			{ timeout: 5_000 },
		);
		const bannerText = await page.locator("flock-donate").evaluate((el) => {
			const provider = el.shadowRoot?.querySelector("flock-donation-provider");
			const confirm = provider?.querySelector(
				"[data-flock-step='confirmation']",
			);
			const banner = confirm?.shadowRoot?.querySelector(
				"[data-testid='confirmation-error-banner']",
			);
			return banner?.textContent ?? "";
		});
		expect(bannerText).toContain("Card declined");
		expect(bannerText).toContain("declined");
		expect(bannerText).toContain("Try again");
		expect(bannerText).toContain("Use bank transfer");
		// Vendor-neutral check.
		expect(bannerText.toLowerCase()).not.toMatch(
			/stripe|braintree|adyen|square|paypal|plaid|finch/,
		);
	});
});

// ---------------------------------------------------------------------------
// B4: Full provider.reset() for "Make another gift"
// ---------------------------------------------------------------------------

test.describe("v1.1-B4: Make another gift fully resets the provider", () => {
	test("clicking 'Make another gift' wipes donor + amount + tokens", async ({
		page,
	}) => {
		await openScenario(page, { mode: "inline", theme: "modern" });
		await page.waitForFunction(
			() => window.__flockTest?.provider?.() !== undefined,
		);
		// Seed all donor fields, then go directly to success step.
		await page.evaluate(() => {
			const provider = window.__flockTest.provider();
			provider.setAmount(2500);
			// One-time only: the embed no longer offers recurring frequencies.
			provider.setFrequency("one-time");
			provider.setFund("general");
			provider.setDonor({
				firstName: "Marie",
				lastName: "Curie",
				email: "marie@example.org",
			});
			provider.setPaymentMethod("card");
			provider.setCardToken("card_tok_e2e_4242");
			provider.setSessionId("sess_e2e_uuid");
			provider.setConfirmationId("conf_e2e_5678");
			provider.setStatus("succeeded");
			provider.setOrgId("org_test_persist");
			provider.goToStep(8);
		});
		await page.waitForSelector("flock-donate >> [data-flock-step='success']", {
			state: "attached",
		});
		await settle(page, 200);
		// Click "Make another gift".
		await page.locator("flock-donate").evaluate((el) => {
			const provider = el.shadowRoot?.querySelector("flock-donation-provider");
			const success = provider?.querySelector("[data-flock-step='success']");
			const btn = success?.shadowRoot?.querySelector<HTMLButtonElement>(
				"[data-testid='success-another']",
			);
			btn?.click();
		});
		await settle(page, 200);
		// Inspect provider state.
		const state = await page.evaluate(() => {
			const provider = window.__flockTest.provider();
			return provider.state;
		});
		// Identity-tier preserved.
		expect(state.publishableKey).toMatch(/^pk_/);
		expect(state.orgId).toBe("org_test_persist");
		// Donor-tier wiped.
		expect(state.amountCents).toBeNull();
		expect(state.donor.firstName).toBe("");
		expect(state.donor.email).toBe("");
		expect(state.cardToken).toBeNull();
		expect(state.sessionId).toBeNull();
		expect(state.confirmationId).toBeNull();
		expect(state.status).toBe("draft");
		expect(state.currentStep).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// B5: Step wiring re-runs on currentStep transitions
// ---------------------------------------------------------------------------

test.describe("v1.1-B5: ConfirmationStep client wires automatically on step change", () => {
	test("declined card surfaces failure WITHOUT manual rewiring of the test bridge", async ({
		page,
	}) => {
		await openScenario(page, {
			mode: "inline",
			theme: "modern",
			mockMode: "confirm_402",
		});
		await page.waitForFunction(
			() => window.__flockTest?.provider?.() !== undefined,
		);
		await page.waitForFunction(() => {
			const embed = document.querySelector("flock-donate") as unknown as {
				backendClient: unknown;
				embedConfig: unknown;
			} | null;
			return embed?.backendClient !== null && embed?.embedConfig !== null;
		});
		// Seed donor flow + jump to confirmation. NOTE: no manual
		// `confirmation.client = embed.backendClient` like the failure-states
		// spec had to do as a workaround. v1.1-B5 wires it automatically.
		await page.evaluate(() => {
			window.__flockTest.seedReady();
		});
		await page.waitForSelector(
			"flock-donate >> [data-flock-step='confirmation']",
			{ state: "attached" },
		);
		await settle(page, 200);
		// Click submit — without the auto-rewiring, the backend client
		// would be null and the failure event would never fire.
		await page.locator("flock-donate").evaluate((el) => {
			const provider = el.shadowRoot?.querySelector("flock-donation-provider");
			const confirm = provider?.querySelector(
				"[data-flock-step='confirmation']",
			);
			const button = confirm?.shadowRoot?.querySelector<HTMLButtonElement>(
				"[data-testid='confirmation-submit']",
			);
			button?.click();
		});
		await page.waitForFunction(
			() =>
				window.__flockEvents.some((e) => e.type === "flock-donation-failed"),
			null,
			{ timeout: 5_000 },
		);
		const events = await page.evaluate(() => window.__flockEvents);
		const failure = events.find(
			(e: { type: string }) => e.type === "flock-donation-failed",
		) as
			| { type: string; detail: { code: string; userMessage: string } }
			| undefined;
		expect(failure?.detail.code).toBe("card_declined");
	});
});
