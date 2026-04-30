import { defineConfig } from "tsup";

/**
 * Dual ESM + CJS build. Two entry points so consumers who only need
 * `verifyWebhook` can import the lighter `./webhooks` bundle and skip the
 * client / model surface entirely.
 */
export default defineConfig({
	entry: {
		index: "src/index.ts",
		webhooks: "src/webhooks.ts",
	},
	format: ["esm", "cjs"],
	dts: true,
	splitting: false,
	sourcemap: true,
	clean: true,
	target: "node18",
	platform: "node",
	minify: false,
	treeshake: true,
	cjsInterop: true,
});
