// Finds payment-processor brand words in text without naming them.
//
// The brand words live only as SHA-256 hashes in ci/processor-brands.sha256
// (that file says why). Text is split into words on every non-alphanumeric
// character and on camelCase boundaries; each word is lower-cased, hashed and
// looked up. Same rule as the SDK's tests/processor-brands.ts.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HASH_FILE = resolve(
	dirname(fileURLToPath(import.meta.url)),
	"../../ci/processor-brands.sha256",
);

const BRAND_HASHES = new Set(
	readFileSync(HASH_FILE, "utf8")
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => /^[0-9a-f]{64}$/.test(l)),
);
if (BRAND_HASHES.size === 0) {
	throw new Error(`no processor brand hashes in ${HASH_FILE}`);
}

const isBrand = (w) =>
	BRAND_HASHES.has(createHash("sha256").update(w.toLowerCase()).digest("hex"));

/**
 * @param {string} text
 * @param {{ substrings?: boolean }} [opts] `substrings: true` also checks
 *   every run of 4 or more letters/digits inside each word, so a brand
 *   glued to other text ("<brand>pay", "my<brand>", "<BRAND>Client") is
 *   found. For donor-visible copy, where any brand fragment is a leak; too
 *   eager for source code.
 * @returns {string[]} the brand words found, as written
 */
export function processorBrandWords(text, opts = {}) {
	const found = [];
	for (const token of String(text).split(/[^A-Za-z0-9]+/)) {
		if (!token) continue;
		const parts = token.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/);
		for (const w of parts.length > 1 ? [token, ...parts] : [token]) {
			if (isBrand(w)) found.push(w);
		}
		if (opts.substrings) {
			for (let i = 0; i < token.length; i++) {
				for (let j = i + 4; j <= token.length; j++) {
					const w = token.slice(i, j);
					if (w !== token && isBrand(w)) found.push(w);
				}
			}
		}
	}
	return found;
}
