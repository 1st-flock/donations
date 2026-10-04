/**
 * Rules in the bundled stylesheet that matter for the give frame and the
 * card fields. The behaviour itself is proven in a browser by
 * smoke/give-frame-local; these pin the rules so they cannot be dropped.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Vitest runs from the package root (pnpm test, pnpm -r test).
const css = readFileSync(
	resolve(process.cwd(), "src/styles.entry.css"),
	"utf8",
);

const flat = css.replace(/\s+/g, " ");

describe("the bundled stylesheet", () => {
	it("hides reCAPTCHA's badge in the give frame only, the way Google documents (visibility, not display)", () => {
		expect(flat).toMatch(
			/\.flock-give-frame \.grecaptcha-badge \{ visibility: hidden; \}/,
		);
		// Nowhere else: on a church's own page <flock-donate> shows no notice, so the badge must stay.
		expect(flat.match(/grecaptcha-badge/g)).toHaveLength(1);
	});

	it("keeps the processor's card-field frames in the light scheme their documents use, so a dark form shows no white box", () => {
		expect(flat).toMatch(
			/\.flock-donate-root #fst-payments-card-number iframe, \.flock-donate-root #fst-payments-card-cvv iframe \{ color-scheme: light; \}/,
		);
	});
});
