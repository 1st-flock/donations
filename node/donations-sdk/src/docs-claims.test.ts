/**
 * Guards the PCI claims in the public docs.
 *
 * PCI DSS Level 1 certification is held by our payment processor; 1st Flock
 * completes its own self-assessment (SAQ). The docs must never credit the
 * certification to 1st Flock or offer a provider attestation download, and
 * must not state an SAQ A question count, which changes between revisions.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DOCS_DIR = join(process.cwd(), "docs", "public");

const docs = readdirSync(DOCS_DIR, { recursive: true, encoding: "utf8" })
	.filter((file) => file.endsWith(".md"))
	.sort()
	.map((file) => ({
		file,
		text: readFileSync(join(DOCS_DIR, file), "utf8"),
	}));

/** Every line matching `pattern`, as `file:line: text`, so a failure says where. */
function linesMatching(pattern: RegExp): string[] {
	return docs.flatMap(({ file, text }) =>
		text
			.split("\n")
			.map((line, index) => ({ line, at: `${file}:${index + 1}: ${line}` }))
			.filter(({ line }) => pattern.test(line))
			.map(({ at }) => at),
	);
}

function readDoc(name: string): string {
	const doc = docs.find(({ file }) => file === name);
	if (!doc) throw new Error(`${name} not found in ${DOCS_DIR}`);
	return doc.text;
}

describe("public docs: who holds which PCI status", () => {
	it("credits Level 1 only to the payment processor or third-party vault", () => {
		const level1 = linesMatching(/Level 1/i);
		expect(level1.length).toBeGreaterThan(0);
		expect(
			level1.filter(
				(line) => !/payment processor|third-party vault/i.test(line),
			),
		).toEqual([]);
	});

	it.each([
		["Service Provider Level 1", /Service Provider Level 1/i],
		["Level 1 Service Provider", /Level 1 Service Provider/i],
		["Provider AoC", /Provider AoC/i],
	])("never says %s", (_phrase, pattern) => {
		expect(linesMatching(pattern)).toEqual([]);
	});
});

describe("public docs: SAQ A question count and cadence", () => {
	it("states no question count", () => {
		expect(linesMatching(/\b\d+\s+(SAQ A\s+)?questions\b/i)).toEqual([]);
	});

	it("does not call the questionnaire quarterly", () => {
		expect(linesMatching(/questions per quarter/i)).toEqual([]);
	});

	it.each([
		"typically completed once a year",
		"at least once every three months",
	])("compliance.md says %s", (phrase) => {
		expect(readDoc("compliance.md")).toContain(phrase);
	});
});
