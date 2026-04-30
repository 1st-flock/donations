import { defineConfig } from "tsup";

/**
 * Build configuration for `@1st-flock/donations-embed` v1.2.0.
 *
 * v1.2.0 mounts the React DonationFlow from `@1st-flock/donations`
 * inside the `<flock-donate>` Lit shell so the SDK and the public
 * donate page share one UI tree. That changes the bundle shape:
 *
 *   - The IIFE bundle (used by `<script src>` consumers) inlines
 *     React + ReactDOM + the React shared library + Tailwind CSS.
 *     Self-contained: customers load one URL, get a fully-functional
 *     `<flock-donate>` element registered globally.
 *
 *   - The ESM bundle (used by bundler consumers via `npm install`)
 *     keeps React + the shared library as externals so the consumer's
 *     bundler can dedupe them with the consumer's own React copy.
 *
 *   - `dist/styles.css` is built separately by `scripts/build-css.mjs`
 *     and read by `src/styles-injector.ts` via the `?text` import
 *     suffix (see esbuild loader config).
 *
 * Determinism notes (Plan 9A — reproducible build):
 *
 *   - `splitting: false` ensures we don't get hash-named chunks like
 *     `chunk-ABCD1234.js` whose names depend on module-graph traversal
 *     order. Single-file output keeps bytes stable.
 *   - `treeshake: true` is deterministic in esbuild — same input graph
 *     produces the same elimination set.
 *   - `NODE_ENV=production` (via the `build` script) toggles `minify`
 *     consistently — same input always yields the same minified output.
 *
 * Verification: `pnpm build:reproducible` runs `pnpm build` twice and
 * diffs md5sums of `index.js` + `index.iife.global.js`.
 */

const isProd = process.env.NODE_ENV === "production";

// Inline-text loader for `?text` suffixed imports — used by
// styles-injector.ts to embed the compiled Tailwind CSS as a string.
const textLoader = {
	".css": "text" as const,
};

// Always-bundle list for the IIFE output: every dep that ships with
// the customer-loadable single-file bundle. The ESM build keeps these
// as externals so npm consumers can dedupe.
const IIFE_NO_EXTERNAL = [
	"react",
	"react-dom",
	"react-dom/client",
	"@tanstack/react-query",
	"@1st-flock/donations",
	"@1st-flock/payments",
	"@radix-ui/react-label",
	"@radix-ui/react-select",
	"@radix-ui/react-slot",
	"@radix-ui/react-switch",
	"@radix-ui/react-tooltip",
	"react-plaid-link",
	"lucide-react",
	"clsx",
	"tailwind-merge",
	"class-variance-authority",
	"@nmipayments/nmi-pay",
	"@nmipayments/nmi-pay-react",
	"@lit/context",
	"lit",
	"lit-html",
];

export default defineConfig([
	{
		// ESM bundles for bundler consumers (main + react entry).
		entry: { index: "src/index.ts", react: "src/react.ts" },
		format: ["esm"],
		target: "es2022",
		dts: true,
		sourcemap: true,
		clean: true,
		splitting: false,
		treeshake: true,
		minify: isProd,
		loader: textLoader,
		// ESM keeps React + shared lib external so consumer's bundler
		// dedupes them with the consumer's own copies.
		external: [
			"react",
			"react-dom",
			"react-dom/client",
			"@tanstack/react-query",
			"@1st-flock/donations",
			"@1st-flock/payments",
		],
	},
	{
		// IIFE bundle for the CDN distribution at payments.1stflock.com
		// (live) and sandbox.payments.1stflock.com (sandbox). Loading via
		// <script src> auto-registers <flock-donate>. This bundle inlines
		// React + the shared library so a customer's site needs no
		// additional packages.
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
		loader: textLoader,
		noExternal: IIFE_NO_EXTERNAL,
		// React reads `process.env.NODE_ENV` at module load — esbuild's
		// `define` substitutes the literal string at build time so we
		// don't need a runtime `process` shim. The value also unlocks
		// React's production-mode optimizations when isProd=true.
		// (Bare `process` references — the few that survive — are
		// shimmed to a stub via `inject` in shims/process-shim.js.)
		define: {
			"process.env.NODE_ENV": JSON.stringify(
				isProd ? "production" : "development",
			),
		},
		inject: ["./shims/process-shim.js"],
	},
]);
