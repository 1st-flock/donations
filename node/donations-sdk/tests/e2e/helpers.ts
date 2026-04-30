/**
 * Shared helpers for the Playwright e2e suite.
 *
 * Pulled out of the spec files so the per-scenario logic stays focused on
 * the assertion, not the boilerplate of "open scenario page → wait for
 * element → grab shadow root".
 */

import { type Page, expect } from "@playwright/test";

export type RenderMode = "inline" | "modal" | "drawer";
export type ThemeName = "modern" | "classic" | "minimal" | "auto";

export interface ScenarioOpts {
	mode: RenderMode;
	theme: ThemeName;
	mockMode?: string;
	noAnalytics?: boolean;
	pk?: string;
}

/** Build the preview-server URL for a given scenario. */
export function scenarioUrl(opts: ScenarioOpts): string {
	const params = new URLSearchParams({
		mode: opts.mode,
		theme: opts.theme,
		mockMode: opts.mockMode ?? "ok",
	});
	if (opts.noAnalytics) params.set("noAnalytics", "1");
	if (opts.pk) params.set("pk", opts.pk);
	return `/scenario?${params.toString()}`;
}

/**
 * Open a scenario page and wait for the embed shell to upgrade. We don't
 * assert on internals here — each spec follows up with its own waits.
 */
export async function openScenario(
	page: Page,
	opts: ScenarioOpts,
): Promise<void> {
	await page.goto(scenarioUrl(opts));
	// Wait for the custom element to upgrade. `customElements.whenDefined`
	// resolves after the IIFE bundle has loaded and registered its tags.
	await page.waitForFunction(
		() => customElements.get("flock-donate") !== undefined,
	);
	await page.waitForSelector("flock-donate");
}

/**
 * Click the trigger button for modal/drawer modes. No-op for inline.
 *
 * NOTE: `<flock-donate-portal>` uses `display: contents` on its host so the
 * wrapper itself is invisible (its surface child is what shows). We wait
 * for `state: "attached"` rather than the default `"visible"` to avoid a
 * spurious timeout — and then wait separately for the surface inside the
 * portal's shadow root to be rendered.
 */
export async function openPortal(page: Page, mode: RenderMode): Promise<void> {
	if (mode === "inline") return;
	await page.locator("flock-donate").evaluate((el) => {
		const trigger =
			el.shadowRoot?.querySelector<HTMLButtonElement>(".flock-trigger");
		trigger?.click();
	});
	await page.waitForSelector("flock-donate-portal[open]", {
		state: "attached",
	});
	// Confirm the surface inside the portal's shadow root has rendered;
	// the dialog role is what assistive tech / axe will key on too.
	await page.waitForFunction(() => {
		const portal = document.querySelector("flock-donate-portal[open]");
		if (!portal) return false;
		const surface = portal.shadowRoot?.querySelector("[role='dialog']");
		return surface !== null && surface !== undefined;
	});
}

/**
 * Wait for the AmountStep heading to be in the rendered tree. For inline
 * mode it lives in the embed's shadow root; for modal/drawer it lives in
 * the portal's shadow root via slot projection.
 */
export async function waitForAmountStep(page: Page): Promise<void> {
	await page.waitForFunction(
		() => {
			// Search every shadow root reachable from document.
			function findHeadingDeep(root: ParentNode): boolean {
				const direct = root.querySelectorAll<HTMLElement>("flock-step-amount");
				if (direct.length > 0) {
					for (const el of Array.from(direct)) {
						const heading = el.shadowRoot?.querySelector("h2.heading");
						if (heading?.textContent?.includes("Choose an amount")) return true;
					}
				}
				// Recurse into shadow roots.
				const all = root.querySelectorAll("*");
				for (const node of Array.from(all)) {
					const sr = (node as HTMLElement).shadowRoot;
					if (sr && findHeadingDeep(sr)) return true;
				}
				return false;
			}
			return findHeadingDeep(document);
		},
		{ timeout: 10_000 },
	);
}

/**
 * Read the bridged event log from the test page. Each entry is
 * `{ type, detail }`; the bridge in preview-server.ts pushes to
 * `window.__flockEvents`.
 */
export async function readEvents(
	page: Page,
): Promise<Array<{ type: string; detail: unknown }>> {
	return page.evaluate(() => {
		const w = window as unknown as {
			__flockEvents?: Array<{ type: string; detail: unknown }>;
		};
		return w.__flockEvents ?? [];
	});
}

/**
 * Filter the event log for a specific event type.
 */
export async function readEventsOfType(
	page: Page,
	type: string,
): Promise<Array<{ type: string; detail: unknown }>> {
	const all = await readEvents(page);
	return all.filter((e) => e.type === type);
}

/**
 * Wait until at least one event of the given type has been recorded.
 */
export async function waitForEvent(
	page: Page,
	type: string,
	timeoutMs = 5_000,
): Promise<void> {
	await page.waitForFunction(
		(eventType) => {
			const w = window as unknown as {
				__flockEvents?: Array<{ type: string }>;
			};
			return (w.__flockEvents ?? []).some((e) => e.type === eventType);
		},
		type,
		{ timeout: timeoutMs },
	);
}

/**
 * Lit's `firstUpdated` runs in microtasks after attribute parsing. Add a
 * short stabilization delay before grabbing screenshots so transitions
 * (which are disabled but still emit a frame) don't bleed into the snap.
 */
export async function settle(page: Page, ms = 200): Promise<void> {
	await page.waitForTimeout(ms);
}

/**
 * Convenience check: returns true if the embed's shadow tree contains an
 * element matching the selector. Useful when assertions need to look
 * inside multiple shadow roots.
 */
export async function shadowContains(
	page: Page,
	selector: string,
): Promise<boolean> {
	return page.evaluate((sel) => {
		function search(root: ParentNode): boolean {
			if (root.querySelector(sel)) return true;
			const all = root.querySelectorAll("*");
			for (const node of Array.from(all)) {
				const sr = (node as HTMLElement).shadowRoot;
				if (sr && search(sr)) return true;
			}
			return false;
		}
		return search(document);
	}, selector);
}
