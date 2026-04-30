/**
 * Bundle-size budget surfaced inside the unit-test run.
 *
 * `pnpm build` already invokes `check-bundle-size.mjs` as a post-build
 * step, but a developer iterating in `pnpm test:watch` would otherwise
 * never see a budget regression until the next `pnpm build`. By running
 * the same script under vitest we ensure a fat-fingered import that
 * doubled the bundle would fail the normal test loop too.
 *
 * The script exits non-zero on overage, which `execFileSync` translates
 * to a thrown `Error` — vitest reports that as a failed test with the
 * script's stderr/stdout attached for debugging. We invoke the script
 * directly via `node` rather than going through `pnpm check-bundle-size`
 * to (a) sidestep shell-quoting concerns and (b) avoid a hard dependency
 * on pnpm being on PATH inside whatever runner happens to invoke vitest.
 */

import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "vitest";

describe("bundle size budget", () => {
	it("each artifact under budget", () => {
		// Walk one level up from `tests/` to the package root so the
		// script resolves `dist/` correctly regardless of the cwd vitest
		// was launched from.
		const root = path.dirname(import.meta.dirname);
		const script = path.join(root, "scripts", "check-bundle-size.mjs");
		// execFileSync does NOT spawn a shell — the script path is passed
		// directly to `node` argv[1], so there's no command-injection
		// surface even if the path were attacker-controlled (it is not).
		execFileSync(process.execPath, [script], { cwd: root, stdio: "inherit" });
	});
});
