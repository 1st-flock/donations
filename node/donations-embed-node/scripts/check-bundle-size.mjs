/**
 * Bundle-size budget — v1.1-C1a equivalent of the donations-embed
 * Playwright budget at `donations-embed/tests/e2e/bundle-size.spec.ts`,
 * adapted for the Node SDK's tsup ESM+CJS output.
 *
 * Run after every `pnpm build` so a regression to a published artifact
 * fails CI loudly rather than silently shipping a fatter SDK to npm. The
 * budgets are chosen with deliberate headroom so day-to-day additions
 * don't churn — but tight enough to flag accidental dependency adds (e.g.
 * pulling in `axios` instead of native `fetch` would push the ESM bundle
 * past 60 KB).
 *
 * v1.0 baseline (commit 4d84078):
 *   - dist/index.js     ESM   ~19.5 KB
 *   - dist/index.cjs    CJS   ~20.1 KB
 *   - dist/webhooks.js  ESM   ~ 5.2 KB
 *   - dist/webhooks.cjs CJS   ~ 5.3 KB
 *
 * If a change legitimately needs more headroom, BUMP the budget here AND
 * call it out in the commit message so reviewers see the intent.
 *
 * Exits with code 1 on the first overage so `pnpm build` (which chains
 * `tsup && pnpm check-bundle-size`) fails the publish workflow.
 */

import fs from "node:fs/promises";
import path from "node:path";

// `import.meta.dirname` is the directory containing this script
// (.../donations-embed-node/scripts). Walk one level up for the package
// root, then into `dist/`.
const root = path.dirname(import.meta.dirname);
const dist = path.join(root, "dist");

const BUDGETS = {
	"index.js": { max: 30 * 1024, label: "ESM" },
	"index.cjs": { max: 30 * 1024, label: "CJS" },
	"webhooks.js": { max: 10 * 1024, label: "Webhooks ESM" },
	"webhooks.cjs": { max: 10 * 1024, label: "Webhooks CJS" },
};

let failed = false;
for (const [file, { max, label }] of Object.entries(BUDGETS)) {
	const p = path.join(dist, file);
	const st = await fs.stat(p).catch(() => null);
	if (!st) {
		console.error(`✗ MISSING: ${file}`);
		failed = true;
		continue;
	}
	const kb = (st.size / 1024).toFixed(2);
	const maxKb = (max / 1024).toFixed(2);
	const pct = ((st.size / max) * 100).toFixed(1);
	if (st.size > max) {
		console.error(
			`✗ ${label} ${file}: ${kb} KB EXCEEDS ${maxKb} KB budget (${pct}%)`,
		);
		failed = true;
	} else {
		console.log(`✓ ${label} ${file}: ${kb} KB / ${maxKb} KB (${pct}%)`);
	}
}
process.exit(failed ? 1 : 0);
