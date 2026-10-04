/**
 * Stylesheet injector — installs the SDK's bundled Tailwind CSS into
 * document.head exactly once per page lifetime.
 *
 * The CSS is bundled at SDK build time by `scripts/build-css.mjs` into
 * `dist/styles.css`. The text content of that file is inlined into
 * this module via tsup's `loader: { ".css": "text" }` setup (see
 * `tsup.config.ts`). That way the iife customer bundle ships ONE
 * file — no separate stylesheet to load, no CORS surprises.
 *
 * The injected `<style>` tag is tagged with `data-flock-donate-css` so
 * the idempotency check is a single querySelector call and so an
 * operator can find it in the DOM if they need to inspect.
 *
 * Multiple `<flock-donate>` instances on one page → one stylesheet,
 * shared by all of them.
 */

// Tsup is configured to load `.css` imports as raw text via esbuild's
// `text` loader (see tsup.config.ts). The import below resolves to a
// string of compiled Tailwind CSS at build time.
import bundledCss from "./_generated/styles.css";

const STYLE_TAG_ID = "flock-donate-bundled-css";

let injected = false;

/**
 * `nonce`: the page's Content-Security-Policy nonce, when the page has one
 * (the give frame's does), so a policy without 'unsafe-inline' admits the
 * stylesheet.
 */
export function ensureStylesheetInjected(nonce?: string): void {
	if (injected) return;
	if (typeof document === "undefined") return;
	if (document.getElementById(STYLE_TAG_ID)) {
		injected = true;
		return;
	}
	const styleEl = document.createElement("style");
	styleEl.id = STYLE_TAG_ID;
	styleEl.setAttribute("data-flock-donate-css", "");
	if (nonce) styleEl.setAttribute("nonce", nonce);
	styleEl.textContent = bundledCss;
	document.head.appendChild(styleEl);
	injected = true;
}
