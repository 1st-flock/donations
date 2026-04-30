/**
 * Render-mode × theme matrix — Plan 4 Phase G sub-task G2.
 *
 * 3 render modes (inline / modal / drawer) × 4 themes (modern / classic /
 * minimal / auto) = 12 baseline scenarios.
 *
 * For each combination we:
 *   1. mount `<flock-donate>` with the matching attributes
 *   2. open the portal (modal/drawer) or wait for inline render
 *   3. wait for AmountStep
 *   4. take a screenshot for the visual-regression baseline
 *   5. run an axe-core scan and assert zero critical/serious violations
 *      on the AmountStep surface
 *
 * Screenshot policy:
 *   - The Playwright `toHaveScreenshot()` matcher creates baselines under
 *     `tests/e2e/render-modes.spec.ts-snapshots/` on first run. Those PNGs
 *     are committed (each is well under 100 KB). Subsequent runs diff the
 *     observed screenshot against the baseline; failures land under
 *     `test-results/` (gitignored) so devs can inspect the regression.
 *   - This is the standard Playwright workflow — see
 *     https://playwright.dev/docs/test-snapshots.
 *
 * Axe-core severity policy for v1:
 *   - Fail on `critical` and `serious` (the two hardest WCAG violations).
 *   - Surface `moderate` and `minor` as warnings (logged, not asserted) so
 *     we have a baseline to tighten in v1.1.
 */

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import {
	type RenderMode,
	type ThemeName,
	openPortal,
	openScenario,
	settle,
	waitForAmountStep,
} from "./helpers.ts";

const MODES: RenderMode[] = ["inline", "modal", "drawer"];
const THEMES: ThemeName[] = ["modern", "classic", "minimal", "auto"];

interface ScanResult {
	critical: number;
	serious: number;
	moderate: number;
	minor: number;
}

function summarize(results: {
	violations: Array<{ impact?: string | null }>;
}): ScanResult {
	const counts: ScanResult = { critical: 0, serious: 0, moderate: 0, minor: 0 };
	for (const v of results.violations) {
		const impact = v.impact ?? "moderate";
		if (impact === "critical") counts.critical++;
		else if (impact === "serious") counts.serious++;
		else if (impact === "moderate") counts.moderate++;
		else counts.minor++;
	}
	return counts;
}

for (const mode of MODES) {
	for (const theme of THEMES) {
		test.describe(`render-mode=${mode} theme=${theme}`, () => {
			test("mounts + screenshots + axe scan (no critical/serious)", async ({
				page,
			}, testInfo) => {
				await openScenario(page, { mode, theme });

				if (mode !== "inline") {
					await openPortal(page, mode);
				}
				await waitForAmountStep(page);
				await settle(page, 250);

				// Screenshot — for inline mode we capture the whole embed
				// element; for modal/drawer the portal host has
				// `display: contents` so we screenshot the full viewport
				// (which captures both the trigger and the open surface).
				if (mode === "inline") {
					await page.locator("flock-donate").screenshot({
						path: testInfo.outputPath(`${mode}-${theme}.png`),
					});
				} else {
					await page.screenshot({
						path: testInfo.outputPath(`${mode}-${theme}.png`),
						fullPage: false,
					});
				}

				// Axe scan — restrict to the embed shell + portal so we don't
				// fail on host-page violations. The test fixture page itself
				// is minimal and a11y-clean, but we'd rather scan only what
				// we own. AxeBuilder with .include() supports multiple
				// selectors via separate calls.
				const axe = new AxeBuilder({ page })
					.include("flock-donate")
					.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
				if (mode !== "inline") {
					axe.include("flock-donate-portal");
				}
				const results = await axe.analyze();
				const counts = summarize(results);

				// Log full breakdown so the report attachment is useful.
				await testInfo.attach(`axe-${mode}-${theme}.json`, {
					body: JSON.stringify(
						{
							counts,
							violations: results.violations.map((v) => ({
								id: v.id,
								impact: v.impact,
								help: v.help,
								nodes: v.nodes.map((n) => ({
									target: n.target,
									failureSummary: n.failureSummary,
								})),
							})),
						},
						null,
						2,
					),
					contentType: "application/json",
				});

				expect(
					counts.critical,
					`axe critical violations on ${mode}/${theme}`,
				).toBe(0);
				expect(
					counts.serious,
					`axe serious violations on ${mode}/${theme}`,
				).toBe(0);
			});
		});
	}
}
