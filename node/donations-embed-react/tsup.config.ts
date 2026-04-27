import { defineConfig } from "tsup";

/**
 * ESM-only build. React 19's modern ecosystem is ESM-first; downstream
 * bundlers (Vite, Next.js, esbuild) handle ESM natively. CJS support is
 * skipped for the React wrapper to keep the bundle small — consumers
 * stuck on CJS-only stacks should use the lower-level
 * `@1st-flock/donations-embed` web component directly.
 */
export default defineConfig({
	entry: {
		index: "src/index.ts",
		"jsx-types": "src/jsx-types.ts",
	},
	format: ["esm"],
	dts: true,
	splitting: false,
	sourcemap: true,
	clean: true,
	target: "es2022",
	minify: true,
	external: ["react", "react-dom", "@1st-flock/donations-embed"],
});
