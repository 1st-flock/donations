/**
 * "Auto" preset — derives a baseline from the host page's `<meta
 * name="theme-color">` and `prefers-color-scheme`. Falls through to the
 * modern preset for any token it cannot derive. Pure JS — no DOM mutations.
 */

import type { Preset } from "../theme-resolver";
import { modernPreset } from "./modern.js";

/**
 * Read the host page's `<meta name="theme-color">` content if present.
 * Returns `null` when the meta tag is absent or its content is empty.
 */
function readMetaThemeColor(): string | null {
	if (typeof document === "undefined") return null;
	const meta = document.querySelector<HTMLMetaElement>(
		'meta[name="theme-color"]',
	);
	const value = meta?.content?.trim();
	return value ? value : null;
}

/**
 * Best-effort dark-mode detection from the host's media query. Returns
 * `false` when no `matchMedia` is available (e.g. older happy-dom builds).
 */
function prefersDark(): boolean {
	if (
		typeof window === "undefined" ||
		typeof window.matchMedia !== "function"
	) {
		return false;
	}
	try {
		return window.matchMedia("(prefers-color-scheme: dark)").matches;
	} catch {
		return false;
	}
}

/**
 * Build the auto preset on demand. Reads the host page's signals fresh
 * each time so a host page that swaps `<meta name="theme-color">` mid-flow
 * is reflected on the next theme resolve.
 */
export function buildAutoPreset(): Preset {
	const themeColor = readMetaThemeColor();
	const dark = prefersDark();
	const fallback = modernPreset.tokens;

	const tokens: Record<string, string> = { ...fallback };

	if (themeColor) {
		tokens["--flock-primary"] = themeColor;
		tokens["--flock-hero-gradient"] = themeColor;
	}

	if (dark) {
		tokens["--flock-surface"] = "#0f172a";
		tokens["--flock-surface-foreground"] = "#f8fafc";
		tokens["--flock-card"] = "#1e293b";
		tokens["--flock-card-foreground"] = "#f8fafc";
		tokens["--flock-border"] = "rgba(248, 250, 252, 0.12)";
	}

	return {
		name: "auto",
		tokens,
	};
}

/**
 * Static handle for the auto preset; the resolver calls `buildAutoPreset`
 * each time so live host-page changes flow through. Re-exported here so
 * callers can reference it by name like the other presets.
 */
export const autoPreset: Preset = {
	name: "auto",
	get tokens() {
		return buildAutoPreset().tokens;
	},
};
