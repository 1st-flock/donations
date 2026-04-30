import { describe, expect, it } from "vitest";
import { STEP_NAMES, STEP_TOTAL, announceStep } from "./step-names";

describe("STEP_NAMES", () => {
	it("has exactly 9 entries (matches the spec step count)", () => {
		expect(STEP_NAMES).toHaveLength(9);
	});

	it("STEP_TOTAL reports 9", () => {
		expect(STEP_TOTAL).toBe(9);
	});

	it("does not include third-party vendor names", () => {
		const all = STEP_NAMES.join(" ").toLowerCase();
		expect(all).not.toContain("stripe");
		expect(all).not.toContain("plaid");
		expect(all).not.toContain("braintree");
		expect(all).not.toContain("paypal");
	});
});

describe("announceStep", () => {
	it("returns 'Step 1 of 9: Choose your gift amount' for step 0", () => {
		expect(announceStep(0)).toBe("Step 1 of 9: Choose your gift amount");
	});

	it("returns 'Step 9 of 9: Thank you' for step 8", () => {
		expect(announceStep(8)).toBe("Step 9 of 9: Thank you");
	});

	it("returns 'Step 6 of 9: Tell us about you' for step 5", () => {
		expect(announceStep(5)).toBe("Step 6 of 9: Tell us about you");
	});

	it("returns null for out-of-range step indices", () => {
		expect(announceStep(-1)).toBeNull();
		expect(announceStep(9)).toBeNull();
		expect(announceStep(100)).toBeNull();
	});
});
