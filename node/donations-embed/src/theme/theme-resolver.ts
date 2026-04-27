/**
 * 4-layer theme resolver for `<flock-donate>`. Top wins per token (CSS
 * cascade convention):
 *
 *   1. Per-page CSS variables (read from `getComputedStyle(document.documentElement)`)
 *   2. Hub theme JSON (cached per org in `localStorage` keyed by org id)
 *   3. Theme preset attribute (`modern | classic | minimal | auto`)
 *   4. Host-page detection (`<meta name="theme-color">` for primary fallback;
 *      consumed via the `auto` preset)
 *
 * The resolver returns a flat token map (`Record<string, string>`); the
 * `<flock-donate>` element injects that into a `:host { … }` style block
 * for the donor flow to consume via `var(--flock-…)`.
 */

import { autoPreset } from "./presets/auto.js";
import { classicPreset } from "./presets/classic.js";
import { minimalPreset } from "./presets/minimal.js";
import { modernPreset } from "./presets/modern.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type PresetName = "modern" | "classic" | "minimal" | "auto";

export interface Preset {
	name: PresetName;
	tokens: Record<string, string>;
}

/**
 * Hub theme JSON shape. The hub stores arbitrary token overrides; we only
 * consume tokens whose names start with `--flock-`. Any other keys are
 * ignored so a hub-side schema change cannot crash the embed.
 */
export interface HubThemeJson {
	tokens?: Record<string, string>;
	updatedAt?: string;
	etag?: string;
}

export interface ResolveThemeOptions {
	/** Preset selected by the `theme` attribute. Defaults to `"modern"`. */
	preset?: PresetName;
	/**
	 * Org id used as the localStorage cache key suffix. When omitted we
	 * skip the localStorage layer entirely.
	 */
	orgId?: string | null;
	/**
	 * Hub-supplied theme JSON. When provided, this short-circuits the
	 * localStorage read and replaces the cached value for `orgId`.
	 */
	hubThemeJson?: HubThemeJson | null;
	/**
	 * Document used to read `:root` CSS variables. Defaults to the global
	 * `document`. Tests can pass a fake or detached document if needed.
	 */
	doc?: Document;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * Canonical token vocabulary the embed knows about. The resolver only ever
 * emits tokens from this list — keeps the surface small and lets us drop
 * unsupported hub-side overrides without surprise.
 */
export const FLOCK_TOKENS = [
	"--flock-primary",
	"--flock-primary-foreground",
	"--flock-accent",
	"--flock-accent-foreground",
	"--flock-surface",
	"--flock-surface-foreground",
	"--flock-card",
	"--flock-card-foreground",
	"--flock-border",
	"--flock-radius",
	"--flock-font-display",
	"--flock-font-body",
	"--flock-hero-gradient",
	"--flock-card-shadow",
	"--flock-currency-font-variant",
] as const;

const HUB_CACHE_PREFIX = "flock-donate:theme:";

const PRESETS: Record<PresetName, Preset> = {
	modern: modernPreset,
	classic: classicPreset,
	minimal: minimalPreset,
	auto: autoPreset,
};

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Look up a registered preset by name. Falls back to `modern` for unknown
 * names so a stale customer config can never wedge the embed.
 */
export function getPreset(name: PresetName | string | undefined): Preset {
	if (name && name in PRESETS) {
		return PRESETS[name as PresetName];
	}
	return modernPreset;
}

/** Build the localStorage key for a given org's cached hub theme JSON. */
export function hubCacheKey(orgId: string): string {
	return `${HUB_CACHE_PREFIX}${orgId}`;
}

/**
 * Locate a usable Storage. We prefer `window.localStorage` (happy-dom /
 * jsdom / real browsers) over the bare `localStorage` global because Node
 * 25 ships its own broken built-in `localStorage` that requires
 * `--localstorage-file=…` to function and silently swallows writes
 * otherwise.
 */
function getStorage(): Storage | null {
	if (typeof window !== "undefined" && window.localStorage) {
		return window.localStorage;
	}
	if (typeof localStorage !== "undefined") {
		return localStorage;
	}
	return null;
}

/**
 * Read the hub theme JSON for the given org from localStorage. Returns
 * `null` when nothing is cached or the cached value is malformed.
 */
export function readHubThemeFromCache(orgId: string): HubThemeJson | null {
	const storage = getStorage();
	if (!storage) return null;
	try {
		const raw = storage.getItem(hubCacheKey(orgId));
		if (!raw) return null;
		const parsed = JSON.parse(raw) as unknown;
		if (
			parsed &&
			typeof parsed === "object" &&
			"tokens" in parsed &&
			parsed.tokens &&
			typeof parsed.tokens === "object"
		) {
			return parsed as HubThemeJson;
		}
		return null;
	} catch {
		return null;
	}
}

/** Persist a hub theme JSON for the given org. Silently no-ops if storage is unavailable. */
export function writeHubThemeToCache(orgId: string, json: HubThemeJson): void {
	const storage = getStorage();
	if (!storage) return;
	try {
		storage.setItem(hubCacheKey(orgId), JSON.stringify(json));
	} catch {
		// localStorage may be unavailable (incognito quota, opt-out) — tolerated.
	}
}

/** Read a single CSS variable from `:root`. Returns `null` when unset. */
export function readRootCssVar(name: string, doc?: Document): string | null {
	const d = doc ?? (typeof document !== "undefined" ? document : null);
	if (!d || typeof window === "undefined") return null;
	try {
		const value = window
			.getComputedStyle(d.documentElement)
			.getPropertyValue(name)
			.trim();
		return value ? value : null;
	} catch {
		return null;
	}
}

/**
 * Filter an arbitrary token map to only the canonical `--flock-*` keys.
 * Defensive — keeps untrusted hub JSON or external CSS vars from injecting
 * unrelated properties into the embed's style block.
 */
function pickFlockTokens(
	source: Record<string, string>,
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const token of FLOCK_TOKENS) {
		const value = source[token];
		if (value !== undefined && value !== null && value !== "") {
			out[token] = value;
		}
	}
	return out;
}

/**
 * Resolve the final token map by merging the 4 layers in precedence order.
 * Higher-numbered layers below have higher precedence (overwrite earlier
 * entries):
 *
 *   layer 1 (lowest):  preset
 *   layer 2:           hub theme JSON (from `hubThemeJson` arg or cache)
 *   layer 3 (highest): per-page CSS vars on `:root`
 *
 * The `auto` preset internally consumes `<meta name="theme-color">` so the
 * spec-listed "host-page detection" layer is realised through layer 1 when
 * `preset === "auto"`.
 */
export function resolveTheme(
	options: ResolveThemeOptions = {},
): Record<string, string> {
	const { preset = "modern", orgId = null, hubThemeJson = null, doc } = options;

	// Layer 1: preset
	const presetTokens = pickFlockTokens(getPreset(preset).tokens);
	const merged: Record<string, string> = { ...presetTokens };

	// Layer 2: hub theme JSON. Prefer the explicit arg; fall back to cache.
	let hub: HubThemeJson | null = hubThemeJson;
	if (!hub && orgId) {
		hub = readHubThemeFromCache(orgId);
	} else if (hub && orgId) {
		// New JSON arrived; refresh the cache so the next resolve without an
		// explicit hubThemeJson still benefits.
		writeHubThemeToCache(orgId, hub);
	}
	if (hub?.tokens) {
		Object.assign(merged, pickFlockTokens(hub.tokens));
	}

	// Layer 3: per-page CSS vars. Read each canonical token from `:root`.
	for (const token of FLOCK_TOKENS) {
		const cssVar = readRootCssVar(token, doc);
		if (cssVar) merged[token] = cssVar;
	}

	return merged;
}

/**
 * Convert a resolved token map into a CSS rule body suitable for injecting
 * into a `:host { … }` block. Each declaration ends with `;`.
 */
export function tokensToCssRule(tokens: Record<string, string>): string {
	return Object.entries(tokens)
		.map(([k, v]) => `${k}: ${v};`)
		.join(" ");
}
