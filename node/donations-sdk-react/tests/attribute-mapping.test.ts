/**
 * Attribute mapping unit tests — pure-function coverage of the
 * camelCase → kebab-case translation table.
 */

import { describe, expect, it } from "vitest";
import {
	ATTRIBUTE_MAPPINGS,
	propsToAttributes,
	valueToAttribute,
} from "../src/attribute-mapping.js";

describe("ATTRIBUTE_MAPPINGS — table coverage", () => {
	it("declares all 16 spec attributes (recurring removed — one-time only)", () => {
		expect(ATTRIBUTE_MAPPINGS.length).toBe(16);
	});

	it("maps every camelCase prop to a kebab-case (or data-) attribute", () => {
		for (const m of ATTRIBUTE_MAPPINGS) {
			expect(m.attribute).toMatch(/^[a-z][a-z0-9-]*$/);
			expect(m.prop).toMatch(/^[a-z][a-zA-Z0-9]*$/);
		}
	});

	it("uses data-no-analytics for noAnalytics (only data- attribute)", () => {
		const noAnalytics = ATTRIBUTE_MAPPINGS.find(
			(m) => m.prop === "noAnalytics",
		);
		expect(noAnalytics?.attribute).toBe("data-no-analytics");
	});
});

describe("valueToAttribute — kind-aware translation", () => {
	it("string: passes strings through, stringifies non-strings", () => {
		expect(valueToAttribute("string", "hello")).toBe("hello");
		expect(valueToAttribute("string", 42)).toBe("42");
	});

	it("string: returns null for null/undefined", () => {
		expect(valueToAttribute("string", null)).toBeNull();
		expect(valueToAttribute("string", undefined)).toBeNull();
	});

	it("boolean: true emits 'true', false REMOVES the attribute", () => {
		expect(valueToAttribute("boolean", true)).toBe("true");
		expect(valueToAttribute("boolean", false)).toBeNull();
	});

	it("boolean: returns null for undefined", () => {
		expect(valueToAttribute("boolean", undefined)).toBeNull();
	});

	it("number: stringifies finite numbers, returns null for NaN/Infinity", () => {
		expect(valueToAttribute("number", 5)).toBe("5");
		expect(valueToAttribute("number", 0)).toBe("0");
		expect(valueToAttribute("number", -1)).toBe("-1");
		expect(valueToAttribute("number", Number.NaN)).toBeNull();
		expect(valueToAttribute("number", Number.POSITIVE_INFINITY)).toBeNull();
	});

	it("comma-list: joins arrays with commas, passes strings through", () => {
		expect(valueToAttribute("comma-list", ["a", "b", "c"])).toBe("a,b,c");
		expect(valueToAttribute("comma-list", "a,b,c")).toBe("a,b,c");
		expect(valueToAttribute("comma-list", [])).toBe("");
		expect(valueToAttribute("comma-list", "")).toBe("");
	});

	it("comma-list: returns null for null", () => {
		expect(valueToAttribute("comma-list", null)).toBeNull();
	});
});

describe("propsToAttributes — full mapping pass", () => {
	it("emits the publishable-key attribute when supplied", () => {
		const attrs = propsToAttributes({ publishableKey: "pk_live_xxx" });
		expect(attrs["publishable-key"]).toBe("pk_live_xxx");
	});

	it("translates every camelCase prop to its kebab-case attribute", () => {
		const attrs = propsToAttributes({
			publishableKey: "pk_live_xxx",
			mode: "modal",
			triggerLabel: "Donate",
			funds: "general,building",
			defaultFund: "general",
			// One-time only: the embed clamps these; the wrapper just forwards.
			frequency: "one-time",
			defaultFrequency: "one-time",
			coverFees: true,
			theme: "modern",
			successMode: "callback",
			successUrl: "https://example.org/thanks",
			suggestedAmounts: "25,50,100",
			minAmount: 5,
			maxAmount: 5000,
			language: "en",
			noAnalytics: true,
		});
		expect(attrs).toEqual({
			"publishable-key": "pk_live_xxx",
			mode: "modal",
			"trigger-label": "Donate",
			funds: "general,building",
			"default-fund": "general",
			frequency: "one-time",
			"default-frequency": "one-time",
			"cover-fees": "true",
			theme: "modern",
			"success-mode": "callback",
			"success-url": "https://example.org/thanks",
			"suggested-amounts": "25,50,100",
			"min-amount": "5",
			"max-amount": "5000",
			language: "en",
			"data-no-analytics": "true",
		});
	});

	it("omits boolean attrs that are false (so the web component reads default)", () => {
		const attrs = propsToAttributes({
			publishableKey: "pk_live_xxx",
			coverFees: false,
			noAnalytics: false,
		});
		expect(attrs["cover-fees"]).toBeUndefined();
		expect(attrs["data-no-analytics"]).toBeUndefined();
	});

	it("has no `recurring` mapping (embed is one-time only)", () => {
		// The prop was removed with guest recurring; a leftover mapping row
		// would silently re-emit the deprecated attribute.
		expect(
			ATTRIBUTE_MAPPINGS.find((m) => m.attribute === "recurring"),
		).toBeUndefined();
	});

	it("omits omitted props entirely", () => {
		const attrs = propsToAttributes({ publishableKey: "pk_live_xxx" });
		expect(Object.keys(attrs)).toEqual(["publishable-key"]);
	});

	it("supports array form of comma-list attributes", () => {
		const attrs = propsToAttributes({
			publishableKey: "pk_live_xxx",
			funds: ["general", "missions"],
			suggestedAmounts: [25, 50, 100],
		});
		expect(attrs.funds).toBe("general,missions");
		expect(attrs["suggested-amounts"]).toBe("25,50,100");
	});

	it("supports empty-string funds (explicit hide picker)", () => {
		const attrs = propsToAttributes({
			publishableKey: "pk_live_xxx",
			funds: "",
		});
		expect(attrs.funds).toBe("");
	});

	it("renders numeric attributes as strings", () => {
		const attrs = propsToAttributes({
			publishableKey: "pk_live_xxx",
			minAmount: 1,
			maxAmount: 9999,
		});
		expect(attrs["min-amount"]).toBe("1");
		expect(attrs["max-amount"]).toBe("9999");
	});
});
