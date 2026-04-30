/**
 * Bundle-size budget surfaced inside the unit-test run — twin of the
 * donations-embed-node bundle-size test. The React wrapper is small
 * enough that one extra accidental import (e.g. pulling in lit's runtime)
 * would double the bundle, so catching that early in `pnpm test` is
 * worth the extra ~300 ms.
 */

import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "vitest";

describe("bundle size budget", () => {
	it("each artifact under budget", () => {
		const root = path.dirname(import.meta.dirname);
		const script = path.join(root, "scripts", "check-bundle-size.mjs");
		// execFileSync does NOT spawn a shell — the script path is passed
		// directly to `node` argv[1], so no command-injection surface.
		execFileSync(process.execPath, [script], { cwd: root, stdio: "inherit" });
	});
});
