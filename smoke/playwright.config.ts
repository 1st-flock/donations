/**
 * Playwright config for the donations-embed E2E smoke suite.
 *
 * Run from `donations/smoke/`:
 *
 *   npm install
 *   npx playwright install --with-deps chromium
 *   npm run smoke           # runs all three specs
 *   npm run smoke:headed    # opens a visible browser
 *
 * SAFETY: globalSetup refuses to start if the configured API URL is a
 * production-looking host. See specs/_lib/guards.ts.
 */
import { defineConfig, devices } from "@playwright/test";

const PREVIEW_PORT = Number.parseInt(process.env["PREVIEW_PORT"] ?? "5174", 10);
const PREVIEW_BASE_URL = `http://localhost:${PREVIEW_PORT}`;
const isCI = !!process.env["CI"];

export default defineConfig({
  testDir: "./specs",
  // Run specs sequentially — they share the seeded tenant and we want
  // failures to be unambiguous (not racing each other for keys/origins).
  fullyParallel: false,
  workers: 1,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  // Fail fast on first error in CI; locally let the operator see all
  // findings.
  maxFailures: isCI ? 1 : undefined,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  // Shared global setup runs the safety guards + boots the orchestrator
  // (in local mode) or hits the staging seed endpoint (in staging mode).
  globalSetup: "./specs/_lib/global-setup.ts",
  globalTeardown: "./specs/_lib/global-teardown.ts",
  reporter: isCI
    ? [
        ["list"],
        ["junit", { outputFile: "test-results/junit.xml" }],
        ["html", { outputFolder: "playwright-report", open: "never" }],
      ]
    : [
        ["list"],
        ["html", { outputFolder: "playwright-report", open: "never" }],
      ],
  use: {
    baseURL: PREVIEW_BASE_URL,
    headless: true,
    screenshot: "only-on-failure",
    trace: "on-first-retry",
    // Capture video on failure — invaluable for debugging the donor flow.
    video: "retain-on-failure",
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
  // The static donor-page server is booted by globalSetup so it stays up
  // across specs. We don't use Playwright's `webServer` field because the
  // server is a tiny Node http server (no separate package.json + scripts).
  outputDir: "test-results",
});
