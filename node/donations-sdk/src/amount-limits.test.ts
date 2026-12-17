import { describe, expect, it } from "vitest";
import { amountLimits } from "./react-mount.js";

describe("amountLimits", () => {
	it.each([
		[undefined, undefined, { min: 1, max: null }],
		[null, null, { min: 1, max: null }],
		[10, 500, { min: 10, max: 500 }],
		[0.5, 100, { min: 1, max: 100 }], // below the $1 floor
		[-5, 100, { min: 1, max: 100 }],
		[Number.NaN, Number.POSITIVE_INFINITY, { min: 1, max: null }],
		[50, 20, { min: 50, max: null }], // max not above min is ignored
		[50, 50, { min: 50, max: null }],
	])("min=%s max=%s -> %o", (min, max, want) => {
		expect(amountLimits(min, max)).toEqual(want);
	});
});
