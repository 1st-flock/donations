/**
 * The CSP hashes of the constant inline <style> elements React renders from
 * the embed bundle. Used by compute-sri.mjs; kept apart so tests can import it
 * without running the manifest build.
 */

import crypto from "node:crypto";

/**
 * The CSP hashes (`sha256-…`) of the constant inline <style> elements React
 * renders from this bundle. A <style> whose text is built at runtime is not a
 * literal and is not found here: it must carry the nonce instead.
 */
export function inlineStyleHashes(source) {
	const literal = String.raw`"((?:[^"\\]|\\.)*)"`;
	const patterns = [
		new RegExp(String.raw`"style",\{children:` + literal, "g"),
		new RegExp(
			String.raw`"style",\{dangerouslySetInnerHTML:\{__html:` + literal,
			"g",
		),
	];
	const hashes = new Set();
	for (const re of patterns) {
		for (const m of source.matchAll(re)) {
			// esbuild writes JSON-compatible escapes except \xHH.
			const text = JSON.parse(
				`"${m[1].replace(/\\x([0-9a-fA-F]{2})/g, "\\u00$1")}"`,
			);
			hashes.add(
				`sha256-${crypto.createHash("sha256").update(text, "utf8").digest("base64")}`,
			);
		}
	}
	return [...hashes].sort();
}
