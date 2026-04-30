/**
 * SRI manifest verification — Plan 9B.
 *
 * Asserts the `dist/sri.json` produced by `pnpm sri` correctly describes
 * the IIFE bundle that ships to the CDN. If the bundle is mutated after
 * the SRI is computed (e.g. by a misbehaving post-build step), this
 * test fails and blocks the release.
 *
 * Why Playwright and not vitest? — the rest of the e2e suite already
 * runs after `pnpm build`, so the dist/ artifacts are guaranteed fresh.
 * Adding it here means we get one consistent run of `pnpm test:e2e`
 * that covers visual regression + accessibility + SRI in a single
 * sweep.
 *
 * The test does NOT re-run `pnpm sri` — that would mask a real-world
 * mismatch (where someone runs `pnpm sri`, then later mutates the
 * bundle). Instead it reads sri.json as-is and re-hashes the bundle.
 */

import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST_DIR = resolve(__dirname, "..", "..", "dist");
const BUNDLE_PATH = resolve(DIST_DIR, "index.iife.global.js");
const SRI_PATH = resolve(DIST_DIR, "sri.json");

interface SriManifest {
	version: string;
	released_at: string;
	bundle: string;
	integrity: string;
	size_bytes: number;
	algorithm: string;
}

test.describe("SRI manifest", () => {
	// biome-ignore lint/correctness/noEmptyPattern: required by Playwright fixture API
	test("dist/sri.json exists and is valid JSON", async ({}) => {
		const raw = await readFile(SRI_PATH, "utf8").catch(() => null);
		expect(raw, `${SRI_PATH} should exist (run \`pnpm sri\`)`).not.toBeNull();
		if (!raw) return;
		expect(() => JSON.parse(raw) as SriManifest).not.toThrow();
	});

	// biome-ignore lint/correctness/noEmptyPattern: required by Playwright fixture API
	test("manifest schema matches contract", async ({}) => {
		const manifest = JSON.parse(
			await readFile(SRI_PATH, "utf8"),
		) as SriManifest;

		// Every consumer (Hub UI snippet generator, R2 publisher, monitoring)
		// reads from this manifest, so the schema is part of the API.
		expect(manifest, "version key").toHaveProperty("version");
		expect(manifest, "released_at key").toHaveProperty("released_at");
		expect(manifest, "bundle key").toHaveProperty("bundle");
		expect(manifest, "integrity key").toHaveProperty("integrity");
		expect(manifest, "size_bytes key").toHaveProperty("size_bytes");
		expect(manifest, "algorithm key").toHaveProperty("algorithm");

		expect(typeof manifest.version, "version is string").toBe("string");
		expect(typeof manifest.released_at, "released_at is string").toBe("string");
		expect(typeof manifest.bundle, "bundle is string").toBe("string");
		expect(typeof manifest.integrity, "integrity is string").toBe("string");
		expect(typeof manifest.size_bytes, "size_bytes is number").toBe("number");
		expect(typeof manifest.algorithm, "algorithm is string").toBe("string");

		// SRI standard form: `{algorithm}-{base64hash}`. Browsers reject
		// any other shape on the integrity= attribute.
		expect(
			manifest.integrity,
			"integrity must follow sha384-{base64} form per W3C SRI",
		).toMatch(/^sha384-[A-Za-z0-9+/]+=*$/);
		expect(manifest.algorithm, "algorithm pinned to sha384").toBe("sha384");

		// released_at must be ISO 8601 UTC.
		expect(
			new Date(manifest.released_at).toISOString(),
			"released_at must round-trip through Date as ISO",
		).toBe(manifest.released_at);

		expect(manifest.size_bytes, "size_bytes positive").toBeGreaterThan(0);
	});

	// biome-ignore lint/correctness/noEmptyPattern: required by Playwright fixture API
	test("integrity hash matches the bundle bytes", async ({}) => {
		const manifest = JSON.parse(
			await readFile(SRI_PATH, "utf8"),
		) as SriManifest;
		const bytes = await readFile(BUNDLE_PATH);

		const recomputed = `sha384-${createHash("sha384")
			.update(bytes)
			.digest("base64")}`;

		expect(
			manifest.integrity,
			`SRI manifest integrity (${manifest.integrity}) does not match recomputed hash (${recomputed}) — the IIFE bundle was mutated after \`pnpm sri\` ran`,
		).toBe(recomputed);
	});

	// biome-ignore lint/correctness/noEmptyPattern: required by Playwright fixture API
	test("size_bytes matches the bundle file size", async ({}) => {
		const manifest = JSON.parse(
			await readFile(SRI_PATH, "utf8"),
		) as SriManifest;
		const fileStat = await stat(BUNDLE_PATH);

		expect(
			manifest.size_bytes,
			`SRI manifest size_bytes (${manifest.size_bytes}) does not match bundle on disk (${fileStat.size})`,
		).toBe(fileStat.size);
	});

	// biome-ignore lint/correctness/noEmptyPattern: required by Playwright fixture API
	test("manifest version matches package.json", async ({}) => {
		const manifest = JSON.parse(
			await readFile(SRI_PATH, "utf8"),
		) as SriManifest;
		const pkg = JSON.parse(
			await readFile(resolve(__dirname, "..", "..", "package.json"), "utf8"),
		);

		expect(
			manifest.version,
			"SRI manifest version drifted from package.json — release would publish wrong tag",
		).toBe(pkg.version);
	});
});
