/// <reference types="node" />
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Finds payment-processor brand words in text without naming them.
 *
 * The brand words live only as SHA-256 hashes in
 * `ci/processor-brands.sha256` (see that file for why). Text is split into
 * words on every non-alphanumeric character and on camelCase boundaries;
 * each word is lower-cased, hashed and looked up.
 */
// Resolved with node:path: the test environment (happy-dom) replaces the
// global URL, which then refuses file: URLs.
const HASH_FILE = resolve(
	dirname(fileURLToPath(import.meta.url)),
	"../../../ci/processor-brands.sha256",
);

const BRAND_HASHES: ReadonlySet<string> = new Set(
	readFileSync(HASH_FILE, "utf8")
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => /^[0-9a-f]{64}$/.test(l)),
);

function words(text: string): string[] {
	const out: string[] = [];
	for (const token of text.split(/[^A-Za-z0-9]+/)) {
		if (!token) continue;
		out.push(token);
		const parts = token.split(
			/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/,
		);
		if (parts.length > 1) out.push(...parts);
	}
	return out;
}

/** A matcher over the given SHA-256 word hashes (exported for its test). */
export function brandMatcher(
	hashes: ReadonlySet<string>,
): (text: string) => string[] {
	return (text) =>
		words(text).filter((w) =>
			hashes.has(createHash("sha256").update(w.toLowerCase()).digest("hex")),
		);
}

/** Words in `text` that are processor brands (as written in `text`). */
export const processorBrandWords = brandMatcher(BRAND_HASHES);

/** Number of brand hashes loaded; a guard against an empty or moved list. */
export const PROCESSOR_BRAND_COUNT = BRAND_HASHES.size;
