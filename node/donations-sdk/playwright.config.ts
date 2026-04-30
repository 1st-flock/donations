/**
 * Playwright configuration for the `<flock-donate>` browser e2e suite.
 *
 * Phase G of Plan 4 — visual + accessibility tests:
 *   - render-mode × theme matrix (12 baseline scenarios)
 *   - failure-state snapshots (5 negative paths)
 *   - WCAG 2.1 AA accessibility scan
 *   - bundle-size budget assertion
 *
 * Run command (from package root):
 *
 *   pnpm install
 *   pnpm exec playwright install chromium
 *   pnpm test:e2e
 *
 * Browser coverage for v1: chromium only. Firefox + webkit can be added in
 * a follow-up — they would mostly catch CSS/animation differences which are
 * out of scope for foundational tests.
 */

import { defineConfig, devices } from "@playwright/test";

const PORT = Number.parseInt(process.env.PORT ?? "5173", 10);
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
	testDir: "./tests/e2e",
	// Don't run unit tests (vitest) here — `pnpm test` handles those.
	testMatch: /.*\.spec\.ts$/,
	// Build dist/ + (re)compute the SRI manifest before any tests run.
	// This guarantees sri.spec.ts has a fresh dist/sri.json to assert
	// against, and bundle-size.spec.ts has the IIFE bundle on disk.
	globalSetup: "./tests/e2e/global-setup.ts",
	// Some scenarios mount portals into document.body and we don't want
	// stale state across files; isolate per-file workers.
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 2 : 0,
	workers: process.env.CI ? 2 : undefined,
	reporter: [
		["list"],
		["html", { open: "never", outputFolder: "playwright-report" }],
	],
	timeout: 30_000,
	expect: {
		timeout: 5_000,
		// Screenshot diffing for visual regression — keep tolerance loose
		// enough that font-rendering differences across machines don't trip
		// the build, but tight enough to catch real layout regressions.
		toHaveScreenshot: {
			maxDiffPixelRatio: 0.02,
			threshold: 0.2,
			animations: "disabled",
		},
	},
	use: {
		baseURL: BASE_URL,
		// Headless because the default GH Actions runner has no display.
		// Use --headed locally to see the embed render in real time.
		headless: true,
		screenshot: "only-on-failure",
		trace: "retain-on-failure",
		video: "retain-on-failure",
		// Disable animations globally — eliminates a major source of
		// screenshot noise in render-modes.spec.ts.
		launchOptions: {
			args: ["--force-prefers-reduced-motion"],
		},
	},
	projects: [
		{
			name: "chromium",
			use: {
				...devices["Desktop Chrome"],
				viewport: { width: 1280, height: 800 },
			},
		},
	],
	webServer: {
		// Boot the preview server (with mock backend) once for the whole
		// run. `node` here is sufficient because Node 25 strips TS natively.
		command: "node tests/e2e/preview-server.ts",
		port: PORT,
		reuseExistingServer: !process.env.CI,
		timeout: 30_000,
		// Ensure the bundle is built before the server tries to serve it.
		// The bundle-size spec re-runs `pnpm build` to validate budgets.
		// Skip rebuild if the dist/ already exists locally so debugging
		// loop is fast; CI always builds fresh because dist isn't committed.
		stdout: "pipe",
		stderr: "pipe",
	},
});
