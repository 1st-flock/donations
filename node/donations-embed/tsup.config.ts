import { defineConfig } from "tsup";

/**
 * Build configuration for `@1st-flock/donations-embed`.
 *
 * Determinism notes (Plan 9A — reproducible build):
 *
 *   - `splitting: false` ensures we don't get hash-named chunks like
 *     `chunk-ABCD1234.js` whose names depend on module-graph traversal
 *     order. Single-file output keeps bytes stable.
 *   - `treeshake: true` is deterministic in esbuild — same input graph
 *     produces the same elimination set.
 *   - Output filenames are explicit (`index.js`, `index.iife.global.js`,
 *     `react.js`); no `[hash]` placeholders.
 *   - We DO NOT inject a build timestamp via `define`/`banner`; tsup's
 *     default emits no clock-dependent values into the bundle.
 *   - `NODE_ENV=production` (via the `build` script) toggles `minify`
 *     consistently — the same input always yields the same minified
 *     output because esbuild's minifier is deterministic.
 *
 * Verification: `pnpm build:reproducible` runs `pnpm build` twice and
 * diffs md5sums of `index.js` + `index.iife.global.js`. CI enforces
 * this on every release.
 */

const isProd = process.env.NODE_ENV === "production";

export default defineConfig([
	{
		// ESM bundles for bundler consumers (main + react entry).
		entry: { index: "src/index.ts", react: "src/react.ts" },
		format: ["esm"],
		target: "es2022",
		dts: true,
		sourcemap: true,
		clean: true,
		// `splitting: false` is required for determinism — splitting names
		// chunks by content hash, which is stable per-input but the chunk
		// boundary discovery itself is sensitive to module-graph ordering.
		splitting: false,
		treeshake: true,
		minify: isProd,
		// `--legal-comments=external` would write license preambles to a
		// separate `.LEGAL.txt` file, keeping the main bundle stable across
		// dependency-version bumps. tsup doesn't expose this directly; we
		// rely on lit's MIT license being short and stable instead.
	},
	{
		// IIFE bundle for the CDN distribution at payments.1stflock.com
		// (live) and sandbox.payments.1stflock.com (sandbox). Loading via
		// <script src> auto-registers <flock-donate>; the bundle uses
		// `document.currentScript?.src` at runtime to detect which CDN
		// host loaded it (see `src/sdk-environment.ts`) and enforces a
		// cross-mismatch error when a `pk_live_*` key is supplied to the
		// sandbox bundle (or vice versa). This is the bundle whose
		// SHA-384 is published as SRI.
		entry: { "index.iife": "src/index.ts" },
		format: ["iife"],
		target: "es2022",
		globalName: "FlockDonate",
		dts: false,
		sourcemap: true,
		clean: false,
		splitting: false,
		treeshake: true,
		minify: isProd,
	},
]);
