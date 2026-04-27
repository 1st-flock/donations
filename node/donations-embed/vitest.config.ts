import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		environment: "happy-dom",
		globals: true,
		setupFiles: ["./tests/setup.ts"],
		// Exclude Playwright e2e specs — they run via `pnpm test:e2e`.
		// Vitest can't import @playwright/test without colliding on the
		// test runtime API.
		exclude: ["**/node_modules/**", "**/dist/**", "tests/e2e/**"],
		coverage: {
			provider: "v8",
			reporter: ["text", "html"],
			thresholds: {
				lines: 80,
				functions: 80,
				branches: 70,
				statements: 80,
			},
		},
	},
});
