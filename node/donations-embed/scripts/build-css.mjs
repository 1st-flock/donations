#!/usr/bin/env node
/**
 * Build the SDK's self-contained Tailwind CSS bundle.
 *
 * The output (`dist/styles.css`) is later inlined into the iife JS
 * bundle via tsup's `text` loader (see `tsup.config.ts`) so customers
 * load exactly one `<script src>` and receive both the JS and the CSS
 * in a single round trip.
 *
 * Tailwind v4 is configured via the `src/styles.entry.css` file. The
 * `@source` directives point at the React shared lib's compiled
 * `dist/` JS (where Tailwind class strings live as plain strings) plus
 * our own SDK source. Any utility used by either tree gets emitted.
 *
 * Dark mode strategy: we use a custom `dark` variant scoped to
 * `.flock-donate-root.dark` so `dark:*` utilities only fire when our
 * wrapper has the `.dark` class. This isolates SDK dark mode from the
 * customer page's own theme system.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "..");
const TAILWIND_INPUT = resolve(REPO_ROOT, "src/styles.entry.css");
// Write to src/_generated/ so esbuild can resolve the import even after
// tsup clears `dist/` at the start of the build. The src/_generated/ dir
// is .gitignored so the build artifact never gets committed.
const TAILWIND_OUTPUT = resolve(REPO_ROOT, "src/_generated/styles.css");

if (!existsSync(dirname(TAILWIND_OUTPUT))) {
	mkdirSync(dirname(TAILWIND_OUTPUT), { recursive: true });
}

if (!existsSync(TAILWIND_INPUT)) {
	writeFileSync(
		TAILWIND_INPUT,
		`@import "tailwindcss";

@variant dark (&:where(.flock-donate-root.dark, .flock-donate-root.dark *));

@source "../../../../libraries/node/donations/dist/**/*.js";
@source "../../../../libraries/node/payments/dist/**/*.js";
@source "../src/**/*.{ts,tsx}";

@theme {
  --color-background: oklch(1 0 0);
  --color-foreground: oklch(0.145 0 0);
  --color-card: oklch(1 0 0);
  --color-card-foreground: oklch(0.145 0 0);
  --color-popover: oklch(1 0 0);
  --color-popover-foreground: oklch(0.145 0 0);
  --color-primary: oklch(0.205 0 0);
  --color-primary-foreground: oklch(0.985 0 0);
  --color-secondary: oklch(0.97 0 0);
  --color-secondary-foreground: oklch(0.205 0 0);
  --color-muted: oklch(0.97 0 0);
  --color-muted-foreground: oklch(0.556 0 0);
  --color-accent: oklch(0.97 0 0);
  --color-accent-foreground: oklch(0.205 0 0);
  --color-destructive: oklch(0.577 0.245 27.325);
  --color-destructive-foreground: oklch(0.985 0 0);
  --color-border: oklch(0.922 0 0);
  --color-input: oklch(0.922 0 0);
  --color-ring: oklch(0.708 0 0);
}

.flock-donate-root.dark {
  --color-background: oklch(0.145 0 0);
  --color-foreground: oklch(0.985 0 0);
  --color-card: oklch(0.205 0 0);
  --color-card-foreground: oklch(0.985 0 0);
  --color-popover: oklch(0.205 0 0);
  --color-popover-foreground: oklch(0.985 0 0);
  --color-primary: oklch(0.985 0 0);
  --color-primary-foreground: oklch(0.205 0 0);
  --color-secondary: oklch(0.269 0 0);
  --color-secondary-foreground: oklch(0.985 0 0);
  --color-muted: oklch(0.269 0 0);
  --color-muted-foreground: oklch(0.708 0 0);
  --color-accent: oklch(0.269 0 0);
  --color-accent-foreground: oklch(0.985 0 0);
  --color-border: oklch(0.269 0 0);
  --color-input: oklch(0.269 0 0);
  --color-ring: oklch(0.439 0 0);
}

.flock-donate-root {
  font-family:
    "Nunito",
    system-ui,
    -apple-system,
    sans-serif;
  color: var(--color-foreground);
  background: var(--color-background);
  border-radius: 12px;
}
`,
	);
}

console.log(`[build-css] tailwindcss v4 → ${TAILWIND_OUTPUT}`);

// Use execFileSync (no shell) — args are all static, no user input,
// but execFile is safer by construction.
execFileSync(
	"pnpm",
	[
		"exec",
		"tailwindcss",
		"-i",
		TAILWIND_INPUT,
		"-o",
		TAILWIND_OUTPUT,
		"--minify",
	],
	{ cwd: REPO_ROOT, stdio: "inherit" },
);

console.log("[build-css] done");
