/**
 * Bundle-size budget — Plan 4 Phase G sub-task G5 (raised in v1.1-B for
 * a11y additions: focus-trap helper + step-name announcer).
 *
 * Asserts the produced bundles stay under their size budgets so we don't
 * silently bloat the embed. Recent actuals:
 *
 *   - dist/index.js              (ESM)  ~80 KB after v1.1-B (was 76.99)
 *   - dist/index.iife.global.js  (IIFE) ~111 KB after v1.1-B (was 107.6)
 *
 * The budgets below are set with deliberate headroom so day-to-day
 * additions don't churn — but tight enough to flag accidental large
 * dependency adds (e.g. accidentally bundling the React shim into the
 * IIFE bundle would push it well past 140 KB).
 *
 * If a change legitimately needs more headroom, BUMP the budget here AND
 * call it out in the commit message so reviewers see the intent.
 *
 * The test runs against `dist/` after a fresh build. The Playwright
 * webServer also serves `dist/` so we're always checking the same
 * artifact that the e2e suite is exercising.
 */

import { stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST_DIR = resolve(__dirname, "..", "..", "dist");

const BUDGETS = {
	"index.js": 88 * 1024, // 88 KB ESM budget (current ~80 KB after v1.1-B)
	"index.iife.global.js": 140 * 1024, // 140 KB IIFE budget (current ~111 KB after v1.1-B)
} as const;

test.describe("bundle size budget", () => {
	for (const [name, budgetBytes] of Object.entries(BUDGETS)) {
		// Empty-pattern destructure satisfies Playwright's first-argument
		// shape rule (it expects `{ ... }`, not a name); biome's
		// noEmptyPattern is suppressed because Playwright won't accept any
		// other form for `test(title, async ({ ... }, testInfo) => …)`.
		// biome-ignore lint/correctness/noEmptyPattern: required by Playwright fixture API
		test(`${name} fits within ${(budgetBytes / 1024).toFixed(0)} KB`, async ({}, testInfo) => {
			const path = resolve(DIST_DIR, name);
			const fileStat = await stat(path).catch(() => null);
			expect(fileStat, `${name} should exist at ${path}`).not.toBeNull();
			if (!fileStat) return;
			const sizeKB = fileStat.size / 1024;
			const budgetKB = budgetBytes / 1024;
			// Print final sizes in test output for tracking.
			testInfo.annotations.push({
				type: "bundle-size",
				description: `${name}: ${sizeKB.toFixed(2)} KB (budget ${budgetKB.toFixed(0)} KB; ${((sizeKB / budgetKB) * 100).toFixed(1)}% of budget)`,
			});
			// Also log to stdout so `pnpm test:e2e` users see it without
			// digging into the report.
			console.log(
				`[bundle-size] ${name}: ${sizeKB.toFixed(2)} KB / ${budgetKB.toFixed(0)} KB budget`,
			);
			expect(
				fileStat.size,
				`${name} (${sizeKB.toFixed(2)} KB) exceeds ${budgetKB.toFixed(0)} KB budget`,
			).toBeLessThanOrEqual(budgetBytes);
		});
	}

	test("dist/ contains all expected entry points", async () => {
		const expected = [
			"index.js",
			"index.iife.global.js",
			"index.d.ts",
			"react.js",
			"react.d.ts",
		];
		for (const name of expected) {
			const fileStat = await stat(resolve(DIST_DIR, name)).catch(() => null);
			expect(fileStat, `dist/${name} should exist`).not.toBeNull();
			expect(
				fileStat?.size,
				`dist/${name} should be non-empty`,
			).toBeGreaterThan(0);
		}
	});
});
