import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	BUILT_CSS,
	MIN_BYTES,
	REQUIRED_CLASSES,
	checkCss,
	classSelector,
	readLibraries,
} from "./check-css.mjs";

/** A stylesheet with a rule for every required class, padded past the size floor. */
function completeCss() {
	const rules = REQUIRED_CLASSES.map(
		(c) => `${classSelector(c)}{color:red}`,
	).join("");
	return `${rules}/*${"x".repeat(MIN_BYTES)}*/`;
}
const allLibraryClasses = REQUIRED_CLASSES.join(" ");

describe("the build's stylesheet check", () => {
	it("escapes a class the way Tailwind writes its selector", () => {
		expect(classSelector("space-y-6")).toBe(".space-y-6");
		expect(classSelector("bg-destructive/10")).toBe(".bg-destructive\\/10");
		expect(classSelector("focus-visible:ring-2")).toBe(
			".focus-visible\\:ring-2",
		);
	});

	it("passes a complete stylesheet", () => {
		expect(checkCss(completeCss(), allLibraryClasses)).toEqual([]);
	});

	it("fails the unstyled stylesheet the v1.4.1 release shipped: small, and none of the form's classes", () => {
		// What Tailwind writes when @source finds nothing: base layer and this package's own few utilities.
		const unstyled = `/*! tailwindcss */.flock-donate-root{color:black}.min-h-full{min-height:100%}/*${"x".repeat(11_000)}*/`;
		const problems = checkCss(unstyled, allLibraryClasses);
		expect(problems).toHaveLength(2);
		expect(problems[0]).toMatch(/bytes; a complete one is over 20000/);
		expect(problems[1]).toMatch(
			/no rule for space-y-6, .*placeholder:text-muted-foreground/,
		);
	});

	it("fails a large stylesheet that is still missing one form class", () => {
		const css = completeCss().replace(
			`${classSelector("bg-destructive/10")}{color:red}`,
			"",
		);
		expect(checkCss(css, allLibraryClasses)).toEqual([
			"the stylesheet has no rule for bg-destructive/10: check the @source lines in src/styles.entry.css",
		]);
	});

	it("fails when the form stops using a listed class, so the list cannot go stale", () => {
		const libraries = allLibraryClasses.replace("grid-cols-3", "grid-cols-4");
		expect(checkCss(completeCss(), libraries)).toEqual([
			"the form's packages no longer use grid-cols-3: update REQUIRED_CLASSES in scripts/check-css.mjs",
		]);
	});

	it("every listed class is used by the installed form packages", () => {
		const libraries = readLibraries();
		expect(REQUIRED_CLASSES.filter((c) => !libraries.includes(c))).toEqual([]);
	});

	it.runIf(existsSync(BUILT_CSS))(
		"the stylesheet this checkout built passes",
		() => {
			expect(
				checkCss(readFileSync(BUILT_CSS, "utf8"), readLibraries()),
			).toEqual([]);
		},
	);
});
