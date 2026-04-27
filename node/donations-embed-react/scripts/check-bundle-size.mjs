/**
 * Bundle-size budget — v1.1-C1b twin of the donations-embed-node check.
 * The React wrapper is intentionally a thin shim around `<flock-donate>`,
 * so its bundle should stay tiny. The 5 KB budget gives ~2 KB of
 * headroom over the current ~3 KB output — enough to absorb a small
 * convenience helper, but tight enough that accidentally importing all of
 * `react-dom` or pulling the entire `donations-embed` web component into
 * the bundle would fail the build immediately.
 *
 * v1.0 baseline (commit 4d84078):
 *   - dist/index.js  ESM  ~3.07 KB
 *
 * The `jsx-types.js` entry is a 37-byte type-only re-export and not
 * worth budgeting separately. If we ever start shipping runtime code
 * through that entry, add it here.
 */

import fs from "node:fs/promises";
import path from "node:path";

const root = path.dirname(import.meta.dirname);
const dist = path.join(root, "dist");

const BUDGETS = {
	"index.js": { max: 5 * 1024, label: "ESM" },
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
