/**
 * Playwright global setup — ensures `dist/` exists with the artifacts the
 * e2e suite reads:
 *
 *   - dist/index.iife.global.js          (bundle-size + SRI tests)
 *   - dist/index.iife.global.js.map      (sourcemap consumed by SRI test)
 *   - dist/sri.json                      (Plan 9B SRI manifest)
 *
 * The build is skipped if dist/ already has the IIFE bundle (so local
 * debug loops stay snappy); sri.json is regenerated unconditionally
 * because it's cheap and avoids "the file is stale" foot-guns.
 */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(__dirname, "..", "..");
const DIST_DIR = resolve(PKG_ROOT, "dist");
const BUNDLE_PATH = resolve(DIST_DIR, "index.iife.global.js");

export default async function globalSetup(): Promise<void> {
	if (!existsSync(BUNDLE_PATH)) {
		console.log("[global-setup] dist/ missing — running pnpm build");
		execFileSync("pnpm", ["build"], {
			cwd: PKG_ROOT,
			stdio: "inherit",
		});
	}

	// Always (re)compute the SRI manifest so the SRI spec assertions
	// run against an up-to-date hash. Cost is < 10 ms.
	console.log("[global-setup] regenerating dist/sri.json");
	execFileSync("pnpm", ["sri"], {
		cwd: PKG_ROOT,
		stdio: "inherit",
	});
}
