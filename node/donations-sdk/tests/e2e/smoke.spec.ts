/**
 * Smoke test — verifies the e2e harness itself before any feature spec
 * runs. If this fails the entire suite is unrunnable, so we keep the
 * assertions minimal: page loads, custom element upgrades, AmountStep
 * appears in the inline tree.
 */

import { expect, test } from "@playwright/test";
import {
	openScenario,
	scenarioUrl,
	waitForAmountStep,
	waitForEvent,
} from "./helpers.ts";

test.describe("e2e infrastructure smoke", () => {
	test("loads the inline scenario and renders AmountStep", async ({ page }) => {
		await openScenario(page, { mode: "inline", theme: "modern" });
		await waitForAmountStep(page);

		// Verify the bridged event log received `flock-donation-opened`.
		await waitForEvent(page, "flock-donation-opened");

		const events = await page.evaluate(() => {
			const w = window as unknown as { __flockEvents: Array<{ type: string }> };
			return w.__flockEvents.map((e) => e.type);
		});
		expect(events).toContain("flock-donation-opened");
	});

	test("modal scenario keeps trigger visible until clicked", async ({
		page,
	}) => {
		await page.goto(scenarioUrl({ mode: "modal", theme: "classic" }));
		await page.waitForFunction(
			() => customElements.get("flock-donate") !== undefined,
		);
		await page.waitForSelector("flock-donate");

		// Trigger button is in shadow root — verify it exists.
		const triggerLabel = await page.locator("flock-donate").evaluate((el) => {
			return el.shadowRoot
				?.querySelector(".flock-trigger")
				?.textContent?.trim();
		});
		expect(triggerLabel).toBeTruthy();

		// Portal should NOT be mounted before trigger click.
		const portalCount = await page.locator("flock-donate-portal").count();
		expect(portalCount).toBe(0);
	});
});
