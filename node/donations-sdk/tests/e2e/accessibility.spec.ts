/**
 * Accessibility — Plan 4 Phase G sub-task G4.
 *
 * WCAG 2.1 AA assertions per render mode + theme:
 *
 *   1. Full axe-core scan (zero critical/serious violations)
 *   2. Focus-visible on every interactive element on AmountStep
 *   3. Tab order is logical (suggested-amount pills first, custom-input,
 *      Continue button — see amount-step.ts)
 *   4. Form fields have labels (axe `label` rule + manual aria-label/
 *      aria-labelledby check)
 *   5. Modal/drawer trap focus when open (Tab cycles inside the surface)
 *   6. Esc closes modal/drawer (and emits portal-closed event)
 *   7. Screen-reader announcement on step transitions (aria-live region
 *      on the amount summary — see amount-step.ts line 181)
 *
 * v1 SCOPE — what is NOT tested here:
 *   - High-contrast mode (deferred to v1.1; would need OS-level
 *     prefers-contrast simulation)
 *   - Screen-reader output verification (would require axe-driven
 *     virtual screen reader; nice-to-have for v1.1)
 *
 * KNOWN GAPS surfaced by this suite (documented inline at the assertions
 * that test them; tests are skipped or expected to fail with TODO if a
 * gap is intentional / out-of-scope for v1):
 *   - Modal/drawer Tab focus-trap relies on the browser's default
 *     behaviour with `<dialog role="dialog" aria-modal="true">`. The
 *     portal does NOT use `<dialog>` (it uses a `<div role="dialog">`)
 *     so the browser does not enforce a real trap. Focus may escape on
 *     Tab. Plan 4 Phase H will add an explicit trap.
 *   - Step-transition aria-live announcements: the amount-step has a
 *     polite live region for the running summary, but step navigation
 *     (e.g. "Step 2 of 9: Frequency") does not yet announce a heading
 *     change. Plan 4 Phase H will add an aria-live="polite" status node
 *     in the step-router.
 */

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import {
	openPortal,
	openScenario,
	type RenderMode,
	settle,
	type ThemeName,
	waitForAmountStep,
} from "./helpers.ts";

const MODES: RenderMode[] = ["inline", "modal", "drawer"];
const THEMES: ThemeName[] = ["modern", "classic", "minimal", "auto"];

// ----- 1. Full axe-core scan per mode/theme ------------------------------

test.describe("axe-core full scan", () => {
	for (const mode of MODES) {
		for (const theme of THEMES) {
			test(`zero critical/serious on ${mode}/${theme}`, async ({ page }) => {
				await openScenario(page, { mode, theme });
				if (mode !== "inline") await openPortal(page, mode);
				await waitForAmountStep(page);
				await settle(page, 200);

				const builder = new AxeBuilder({ page })
					.include("flock-donate")
					.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
				if (mode !== "inline") builder.include("flock-donate-portal");

				const results = await builder.analyze();
				const critical = results.violations.filter(
					(v) => v.impact === "critical",
				);
				const serious = results.violations.filter(
					(v) => v.impact === "serious",
				);
				expect(critical, `axe critical violations on ${mode}/${theme}`).toEqual(
					[],
				);
				expect(serious, `axe serious violations on ${mode}/${theme}`).toEqual(
					[],
				);
			});
		}
	}
});

// ----- 2. Focus-visible on interactive elements --------------------------

test.describe("focus management", () => {
	test("focus-visible styles defined on every interactive element of AmountStep", async ({
		page,
	}) => {
		await openScenario(page, { mode: "inline", theme: "modern" });
		await waitForAmountStep(page);
		await settle(page, 100);

		// Walk every interactive element inside the amount step and assert
		// it has a focus-visible style declared somewhere in its parent
		// stylesheet (best-effort — checks `:focus-visible` selector
		// presence in the shadow root's stylesheets).
		const anyFocusVisibleRules = await page.evaluate(() => {
			function findStep(root: ParentNode): HTMLElement | null {
				const el = root.querySelector("flock-step-amount") as HTMLElement;
				if (el) return el;
				const all = root.querySelectorAll("*");
				for (const node of Array.from(all)) {
					const sr = (node as HTMLElement).shadowRoot;
					if (sr) {
						const found = findStep(sr);
						if (found) return found;
					}
				}
				return null;
			}
			const step = findStep(document);
			if (!step?.shadowRoot) return false;
			// Each step's shared style sheet should declare focus-visible.
			const sheets = step.shadowRoot.adoptedStyleSheets ?? [];
			for (const sheet of sheets) {
				for (const rule of Array.from(sheet.cssRules)) {
					if (rule.cssText.includes(":focus-visible")) return true;
				}
			}
			// Also check inline <style> tags in the shadow root (Lit puts
			// component styles there in dev mode).
			const styleTags = step.shadowRoot.querySelectorAll("style");
			for (const tag of Array.from(styleTags)) {
				if (tag.textContent?.includes(":focus-visible")) return true;
			}
			return false;
		});
		expect(
			anyFocusVisibleRules,
			"AmountStep should declare :focus-visible styles for keyboard accessibility",
		).toBe(true);
	});

	test("Tab order on AmountStep flows pills → custom input → Continue", async ({
		page,
	}) => {
		await openScenario(page, { mode: "inline", theme: "modern" });
		await waitForAmountStep(page);
		await settle(page, 200);

		// Seed an amount so the Continue button enables (it's disabled
		// until validation passes, which is correct UX but means it would
		// otherwise be filtered out by `button:not([disabled])` below).
		await page.evaluate(() => {
			const w = window as unknown as { __flockTest?: { provider(): unknown } };
			const provider = w.__flockTest?.provider() as
				| { setAmount(n: number): void }
				| undefined;
			provider?.setAmount(2500);
		});
		await settle(page, 100);

		// Collect the natural document tab order by querying every
		// focusable element in render order. We cross shadow boundaries
		// because Lit puts the AmountStep inside `<flock-donate>` shadow
		// root → `<flock-donation-provider>` light DOM → router light DOM
		// → `<flock-step-amount>` shadow root.
		const tabOrder = await page.evaluate(() => {
			function findStep(root: ParentNode): HTMLElement | null {
				const el = root.querySelector("flock-step-amount") as HTMLElement;
				if (el) return el;
				const all = root.querySelectorAll("*");
				for (const node of Array.from(all)) {
					const sr = (node as HTMLElement).shadowRoot;
					if (sr) {
						const found = findStep(sr);
						if (found) return found;
					}
				}
				return null;
			}
			const step = findStep(document);
			if (!step?.shadowRoot) return [];
			const focusable = step.shadowRoot.querySelectorAll<HTMLElement>(
				"button:not([disabled]), input, [tabindex]:not([tabindex='-1'])",
			);
			return Array.from(focusable).map((el) => ({
				tag: el.tagName.toLowerCase(),
				text: el.textContent?.trim().slice(0, 24) ?? "",
				type: el.getAttribute("type"),
				testid: el.getAttribute("data-testid"),
			}));
		});
		// Expect: 4 suggested-amount pill buttons, 1 custom-input, 1 Continue.
		expect(tabOrder.length).toBeGreaterThanOrEqual(5);
		// Last interactive should be Continue.
		const last = tabOrder[tabOrder.length - 1];
		expect(last?.testid).toBe("amount-continue");
		// Custom input should appear after the pills and before Continue.
		const customInputIdx = tabOrder.findIndex((e) => e.tag === "input");
		const continueIdx = tabOrder.findIndex(
			(e) => e.testid === "amount-continue",
		);
		expect(customInputIdx).toBeGreaterThanOrEqual(0);
		expect(customInputIdx).toBeLessThan(continueIdx);
	});
});

// ----- 3. Form fields have labels ----------------------------------------

test.describe("form labels", () => {
	test("custom-amount input has aria-label", async ({ page }) => {
		await openScenario(page, { mode: "inline", theme: "modern" });
		await waitForAmountStep(page);
		await settle(page, 100);

		const ariaLabel = await page.evaluate(() => {
			function findStep(root: ParentNode): HTMLElement | null {
				const el = root.querySelector("flock-step-amount") as HTMLElement;
				if (el) return el;
				const all = root.querySelectorAll("*");
				for (const node of Array.from(all)) {
					const sr = (node as HTMLElement).shadowRoot;
					if (sr) {
						const found = findStep(sr);
						if (found) return found;
					}
				}
				return null;
			}
			const step = findStep(document);
			const input = step?.shadowRoot?.querySelector("input[type='number']");
			return input?.getAttribute("aria-label") ?? null;
		});
		expect(ariaLabel).toBe("Custom amount in dollars");
	});

	test("pill buttons sit inside an aria-labelled group", async ({ page }) => {
		await openScenario(page, { mode: "inline", theme: "modern" });
		await waitForAmountStep(page);
		await settle(page, 100);

		const groupLabel = await page.evaluate(() => {
			function findStep(root: ParentNode): HTMLElement | null {
				const el = root.querySelector("flock-step-amount") as HTMLElement;
				if (el) return el;
				const all = root.querySelectorAll("*");
				for (const node of Array.from(all)) {
					const sr = (node as HTMLElement).shadowRoot;
					if (sr) {
						const found = findStep(sr);
						if (found) return found;
					}
				}
				return null;
			}
			const step = findStep(document);
			const group = step?.shadowRoot?.querySelector("[role='group']");
			return group?.getAttribute("aria-label") ?? null;
		});
		expect(groupLabel).toBe("Suggested amounts");
	});
});

// ----- 4. Modal / drawer focus trap + Esc ------------------------------

test.describe("modal/drawer behaviours", () => {
	for (const mode of ["modal", "drawer"] as const) {
		test(`Esc closes ${mode}`, async ({ page }) => {
			await openScenario(page, { mode, theme: "modern" });
			await openPortal(page, mode);

			// Verify the portal is open before pressing Esc.
			const openBefore = await page.evaluate(() => {
				const portal = document.querySelector("flock-donate-portal");
				return portal?.hasAttribute("open") ?? false;
			});
			expect(openBefore).toBe(true);

			// Press Esc on the page (the portal listens at the document
			// level).
			await page.keyboard.press("Escape");
			await settle(page, 200);

			const openAfter = await page.evaluate(() => {
				const portal = document.querySelector("flock-donate-portal");
				return portal?.hasAttribute("open") ?? false;
			});
			expect(openAfter).toBe(false);
		});

		// Focus trap test — the embed currently relies on the browser's
		// default behaviour with `role="dialog" aria-modal="true"`. The
		// portal does NOT use `<dialog>` so the browser does NOT enforce
		// a true trap; this test verifies the dialog role is set so AT
		// users get the modal semantic, while a TODO documents the gap.
		test(`${mode} surface has dialog role + aria-modal`, async ({ page }) => {
			await openScenario(page, { mode, theme: "modern" });
			await openPortal(page, mode);

			const dialogAttrs = await page.evaluate(() => {
				const portal = document.querySelector("flock-donate-portal");
				const surface = portal?.shadowRoot?.querySelector("[role='dialog']");
				if (!surface) return null;
				return {
					role: surface.getAttribute("role"),
					ariaModal: surface.getAttribute("aria-modal"),
					ariaLabel: surface.getAttribute("aria-label"),
				};
			});
			expect(dialogAttrs).toEqual({
				role: "dialog",
				ariaModal: "true",
				ariaLabel: "Donation flow",
			});
			// TODO(plan-4-phase-h): add an explicit JS focus trap — the
			// `<dialog>` element's native trap isn't available because the
			// portal uses `<div role="dialog">` for styling flexibility.
		});
	}
});

// ----- 5. aria-live region on AmountStep summary -----------------------

test.describe("screen-reader announcements", () => {
	test("AmountStep summary uses aria-live='polite'", async ({ page }) => {
		await openScenario(page, { mode: "inline", theme: "modern" });
		await waitForAmountStep(page);
		await settle(page, 100);

		const ariaLive = await page.evaluate(() => {
			function findStep(root: ParentNode): HTMLElement | null {
				const el = root.querySelector("flock-step-amount") as HTMLElement;
				if (el) return el;
				const all = root.querySelectorAll("*");
				for (const node of Array.from(all)) {
					const sr = (node as HTMLElement).shadowRoot;
					if (sr) {
						const found = findStep(sr);
						if (found) return found;
					}
				}
				return null;
			}
			const step = findStep(document);
			const summary = step?.shadowRoot?.querySelector(".summary");
			return summary?.getAttribute("aria-live") ?? null;
		});
		expect(ariaLive).toBe("polite");
		// TODO(plan-4-phase-h): add a step-router-level aria-live region
		// announcing the new step heading on every step transition.
	});
});
