/**
 * Compute the Subresource Integrity (SRI) hash for the IIFE bundle.
 *
 * Plan 9B output: writes `dist/sri.json` containing the SHA-384 base64
 * integrity string in the exact form a browser's `integrity=` attribute
 * expects (`sha384-{base64}`), per https://www.w3.org/TR/SRI/.
 *
 * The release workflow uploads this file to R2 at
 * `donations-embed-cdn/sri/v${VERSION}.json` so the Hub UI snippet
 * generator (Plan 6B) can fetch the canonical hash without re-running
 * the build.
 *
 * Why SHA-384 and not SHA-256?
 *   - The SRI spec allows sha256/sha384/sha512. sha384 is the NIST
 *     recommendation and the most common deployment in the wild
 *     (Cloudflare CDN, jsDelivr default).
 *   - sha512 is overkill for a 100 KB bundle and produces a noticeably
 *     longer integrity string in HTML.
 *
 * The manifest also lists `inline_style_hashes`: the CSP hash of every
 * constant `<style>` element React renders from the bundle (a library's
 * `jsx("style", { children: "…" })` or `dangerouslySetInnerHTML: { __html:
 * "…" }`). Such an element cannot carry the give frame's nonce, so the CDN
 * router (src/give-frame-policy.ts in the 1st-flock/donations-router
 * repository) reads them from this manifest at request time and puts them in
 * the give frame's Content-Security-Policy. They are read from the bundle
 * bytes themselves, so they always match what ships. The field name and its
 * `sha256-…` form are that repository's contract: change them together.
 *
 * Why base64 (not hex)?
 *   - The SRI attribute syntax is strictly base64; hex is non-conformant
 *     and Chrome/Firefox/Safari will refuse to load the script.
 */

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { inlineStyleHashes } from "./inline-style-hashes.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, "..", "dist");
const bundlePath = path.join(distDir, "index.iife.global.js");

// Read the bundle bytes — this is what the browser will fetch from
// the CDN, so this is what must be hashed. (Source maps are NOT
// covered by SRI; only the executed script.)
const bundle = await fs.readFile(bundlePath);

const hash = crypto.createHash("sha384").update(bundle).digest("base64");
const integrity = `sha384-${hash}`;

// Read package.json to pin the version into the manifest. We avoid
// `process.env.npm_package_version` because that's only populated when
// the script is invoked via `npm run` / `pnpm run`; running the script
// directly (e.g. for debugging) would leave it undefined.
const pkgPath = path.join(__dirname, "..", "package.json");
const pkg = JSON.parse(await fs.readFile(pkgPath, "utf8"));

const manifest = {
	version: pkg.version,
	released_at: new Date().toISOString(),
	bundle: "donations-embed.iife.js",
	integrity,
	size_bytes: bundle.length,
	algorithm: "sha384",
	inline_style_hashes: inlineStyleHashes(bundle.toString("utf8")),
};

const outPath = path.join(distDir, "sri.json");
await fs.writeFile(outPath, `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`SRI hash for v${manifest.version}: ${integrity}`);
console.log(`  bundle: ${bundlePath}`);
console.log(`  size:   ${manifest.size_bytes} bytes`);
console.log(`  output: ${outPath}`);
