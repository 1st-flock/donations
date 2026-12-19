/// <reference types="node" />
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
	brandMatcher,
	PROCESSOR_BRAND_COUNT,
	processorBrandWords,
} from "./processor-brands";

const sha = (w: string) => createHash("sha256").update(w).digest("hex");

describe("processor brand matcher", () => {
	it("loads the hash list", () => {
		expect(PROCESSOR_BRAND_COUNT).toBeGreaterThanOrEqual(7);
	});

	it("finds a listed word in any case, inside URLs, ids and camelCase", () => {
		const match = brandMatcher(new Set([sha("acmepay")]));
		expect(match("Paid with AcmePay.")).toEqual(["AcmePay"]);
		expect(match("https://js.acmepay.example/loader.js")).toEqual(["acmepay"]);
		expect(match("acmepay-number-fst-card")).toEqual(["acmepay"]);
		expect(match("useAcmepayJs")).toEqual(["Acmepay"]);
		expect(match("ACMEPAY_API_KEY")).toEqual(["ACMEPAY"]);
		expect(match("ACMEPAYClient")).toEqual(["ACMEPAY"]);
	});

	it("does not match a listed word inside a longer word", () => {
		const match = brandMatcher(new Set([sha("acme")]));
		expect(match("acmepay")).toEqual([]);
	});

	it("finds no processor brand in neutral donor copy", () => {
		expect(
			processorBrandWords(
				"Your card was declined. Please try another card or bank transfer.",
			),
		).toEqual([]);
	});
});
