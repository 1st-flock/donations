#!/usr/bin/env node
/**
 * Build the SDK's self-contained Tailwind CSS bundle.
 *
 * The output (`dist/styles.css`) is later inlined into the iife JS
 * bundle via tsup's `text` loader (see `tsup.config.ts`) so customers
 * load exactly one `<script src>` and receive both the JS and the CSS
 * in a single round trip.
 *
 * Tailwind v4 is configured via the `src/styles.entry.css` file. Its
 * `@source` directives point at the form packages' compiled `dist/` JS
 * as INSTALLED in this package's node_modules (`@1st-flock/donations`,
 * `@1st-flock/payments`; Tailwind class strings live there as plain
 * strings) plus our own SDK source, so the stylesheet always matches the
 * exact versions the bundle inlines, in any checkout and in CI. Any
 * utility used by either tree gets emitted. `scripts/check-css.mjs`
 * then fails the build if the form's classes are missing.
 *
 * Dark mode strategy: we use a custom `dark` variant scoped to
 * `.flock-donate-root.dark` so `dark:*` utilities only fire when our
 * wrapper has the `.dark` class. This isolates SDK dark mode from the
 * customer page's own theme system.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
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
	throw new Error(`[build-css] ${TAILWIND_INPUT} is missing`);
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
