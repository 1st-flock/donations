#!/usr/bin/env node
/**
 * Fail the build when the compiled stylesheet is missing the donation form's
 * classes.
 *
 * The form itself (DonationFlow, PaymentForm and their parts) lives in the
 * `@1st-flock/donations` and `@1st-flock/payments` packages, so Tailwind only
 * emits its utilities when `src/styles.entry.css` points `@source` at those
 * packages' built files. When that path resolves to nothing, Tailwind says
 * nothing either: the bundle still builds, with a stylesheet of about 11 KB
 * that styles only this package's own few elements, and the form renders
 * unstyled. That is what the v1.4.1 release shipped (its bundle's stylesheet
 * is 11,577 characters and has none of the classes below), because the paths
 * pointed outside the repository, at a sibling checkout CI never has.
 *
 * This check reads the stylesheet `scripts/build-css.mjs` wrote and requires:
 *   - a rule for every class in REQUIRED_CLASSES: utilities the form uses that
 *     only the form's packages use (none of them appear in this package's own
 *     source, so only a stylesheet built from the form's packages has them);
 *   - each of those classes still to be used by the installed packages, so
 *     the list cannot quietly go stale when the form changes;
 *   - a size no smaller than MIN_BYTES.
 *
 * Run by `pnpm build` between build:css and tsup, so a build that would ship
 * an unstyled form stops before it produces a bundle.
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Utilities the form's packages use and this package's own source does not. */
export const REQUIRED_CLASSES = [
	"space-y-6", // the flow's step layout
	"space-y-4",
	"rounded-lg", // summary, alerts, method cards
	"rounded-md", // inputs and buttons
	"border-input", // every input's border
	"h-10", // input and button height
	"grid-cols-3", // suggested amounts
	"bg-primary", // the primary (Pay / Next) button
	"text-primary-foreground",
	"bg-destructive/10", // the payment error
	"border-destructive/50",
	"text-destructive",
	"focus-visible:ring-2", // keyboard focus on inputs and buttons
	"disabled:opacity-50",
	"placeholder:text-muted-foreground",
];

/** Where scripts/build-css.mjs writes the stylesheet. */
export const BUILT_CSS = resolve(
	dirname(fileURLToPath(import.meta.url)),
	"../src/_generated/styles.css",
);

/** A complete stylesheet is about 34 KB; the broken one was about 11 KB. */
export const MIN_BYTES = 20_000;

/** The selector Tailwind writes for a class: every character outside [A-Za-z0-9_-] escaped. */
export function classSelector(cls) {
	return `.${cls.replace(/[^A-Za-z0-9_-]/g, (c) => `\\${c}`)}`;
}

/**
 * The problems with `css`, given the text of the form's packages (`libraries`);
 * an empty list when the stylesheet is complete.
 */
export function checkCss(css, libraries) {
	const problems = [];
	const bytes = Buffer.byteLength(css, "utf8");
	if (bytes < MIN_BYTES) {
		problems.push(
			`the stylesheet is ${bytes} bytes; a complete one is over ${MIN_BYTES} (Tailwind found none of the form's classes?)`,
		);
	}
	const missing = REQUIRED_CLASSES.filter(
		(cls) => !css.includes(classSelector(cls)),
	);
	if (missing.length > 0) {
		problems.push(
			`the stylesheet has no rule for ${missing.join(", ")}: check the @source lines in src/styles.entry.css`,
		);
	}
	const unused = REQUIRED_CLASSES.filter((cls) => !libraries.includes(cls));
	if (unused.length > 0) {
		problems.push(
			`the form's packages no longer use ${unused.join(", ")}: update REQUIRED_CLASSES in scripts/check-css.mjs`,
		);
	}
	return problems;
}

/** The installed form packages' built code, found the way the bundler finds it. */
export function readLibraries() {
	return ["@1st-flock/donations", "@1st-flock/payments"]
		.map((name) =>
			readFileSync(fileURLToPath(import.meta.resolve(name)), "utf8"),
		)
		.join("\n");
}

const isMain =
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
	const cssPath = BUILT_CSS;
	const css = readFileSync(cssPath, "utf8");
	const problems = checkCss(css, readLibraries());
	if (problems.length > 0) {
		console.error(`[check-css] ${cssPath} would ship an unstyled form:`);
		for (const p of problems) console.error(`  - ${p}`);
		process.exit(1);
	}
	console.log(
		`[check-css] ok: ${Buffer.byteLength(css, "utf8")} bytes, all ${REQUIRED_CLASSES.length} form classes present`,
	);
}
