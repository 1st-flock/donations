import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { autoPreset, buildAutoPreset } from "./presets/auto";
import { classicPreset } from "./presets/classic";
import { minimalPreset } from "./presets/minimal";
import { modernPreset } from "./presets/modern";
import {
	FLOCK_TOKENS,
	getPreset,
	hubCacheKey,
	readHubThemeFromCache,
	readRootCssVar,
	resolveTheme,
	tokensToCssRule,
	writeHubThemeToCache,
} from "./theme-resolver";

/**
 * Use `window.localStorage` explicitly (happy-dom Storage) — Node 25's
 * built-in global `localStorage` is broken without `--localstorage-file`.
 */
const ls = window.localStorage;

function clearLocalStorage(): void {
	const keys: string[] = [];
	for (let i = 0; i < ls.length; i++) {
		const key = ls.key(i);
		if (key) keys.push(key);
	}
	for (const key of keys) ls.removeItem(key);
}

describe("modernPreset", () => {
	it("matches the spec §6.1 reference", () => {
		// Hero gradient
		expect(modernPreset.tokens["--flock-hero-gradient"]).toBe(
			"linear-gradient(135deg, #0f172a 0%, #1e293b 50%, #1e3a8a 100%)",
		);
		// Display font
		expect(modernPreset.tokens["--flock-font-display"]).toContain("Georgia");
		// Body font
		expect(modernPreset.tokens["--flock-font-body"]).toContain("system-ui");
		// Surface
		expect(modernPreset.tokens["--flock-surface"]).toBe("#fafaf7");
		expect(modernPreset.tokens["--flock-card"]).toBe("#ffffff");
		// Card shadow (matches spec exactly)
		expect(modernPreset.tokens["--flock-card-shadow"]).toBe(
			"0 1px 2px rgba(15, 23, 42, 0.04), 0 24px 48px -16px rgba(15, 23, 42, 0.18)",
		);
		// Currency tabular nums
		expect(modernPreset.tokens["--flock-currency-font-variant"]).toBe(
			"tabular-nums",
		);
	});
	it("declares all canonical tokens", () => {
		for (const token of FLOCK_TOKENS) {
			expect(modernPreset.tokens[token]).toBeDefined();
		}
	});
});

describe("classicPreset", () => {
	it("declares all canonical tokens", () => {
		for (const token of FLOCK_TOKENS) {
			expect(classicPreset.tokens[token]).toBeDefined();
		}
	});
});

describe("minimalPreset", () => {
	it("declares all canonical tokens", () => {
		for (const token of FLOCK_TOKENS) {
			expect(minimalPreset.tokens[token]).toBeDefined();
		}
	});
	it("uses zero radius and no shadow", () => {
		expect(minimalPreset.tokens["--flock-radius"]).toBe("0px");
		expect(minimalPreset.tokens["--flock-card-shadow"]).toBe("none");
	});
});

describe("getPreset", () => {
	it("returns the requested preset by name", () => {
		expect(getPreset("modern")).toBe(modernPreset);
		expect(getPreset("classic")).toBe(classicPreset);
		expect(getPreset("minimal")).toBe(minimalPreset);
	});
	it("returns the auto preset object for 'auto'", () => {
		const p = getPreset("auto");
		expect(p.name).toBe("auto");
	});
	it("falls back to modern for unknown names", () => {
		expect(getPreset("unknown")).toBe(modernPreset);
		expect(getPreset(undefined)).toBe(modernPreset);
	});
});

describe("hubCacheKey", () => {
	it("namespaces the org id with the canonical prefix", () => {
		expect(hubCacheKey("org_42")).toBe("flock-donate:theme:org_42");
	});
});

describe("hub theme localStorage cache", () => {
	beforeEach(() => {
		clearLocalStorage();
	});
	afterEach(() => {
		clearLocalStorage();
	});

	it("returns null when nothing is cached", () => {
		expect(readHubThemeFromCache("org_x")).toBeNull();
	});
	it("round-trips a JSON object", () => {
		const json = {
			tokens: { "--flock-primary": "#bada55" },
			updatedAt: "2026-04-25",
			etag: '"abc"',
		};
		writeHubThemeToCache("org_y", json);
		expect(readHubThemeFromCache("org_y")).toEqual(json);
	});
	it("returns null on malformed JSON", () => {
		ls.setItem(hubCacheKey("org_z"), "not-json");
		expect(readHubThemeFromCache("org_z")).toBeNull();
	});
	it("returns null on a cached payload missing tokens", () => {
		ls.setItem(hubCacheKey("org_z"), JSON.stringify({ foo: "bar" }));
		expect(readHubThemeFromCache("org_z")).toBeNull();
	});
});

describe("readRootCssVar", () => {
	beforeEach(() => {
		document.documentElement.removeAttribute("style");
	});
	it("returns null when the var is unset", () => {
		expect(readRootCssVar("--flock-primary")).toBeNull();
	});
	it("returns the var when set on :root", () => {
		document.documentElement.style.setProperty("--flock-primary", "#cc00cc");
		expect(readRootCssVar("--flock-primary")).toBe("#cc00cc");
	});
});

describe("resolveTheme", () => {
	beforeEach(() => {
		clearLocalStorage();
		document.documentElement.removeAttribute("style");
		for (const m of document.head.querySelectorAll(
			'meta[name="theme-color"]',
		)) {
			m.remove();
		}
	});

	it("returns the modern preset by default", () => {
		const tokens = resolveTheme();
		expect(tokens["--flock-primary"]).toBe(
			modernPreset.tokens["--flock-primary"],
		);
		expect(tokens["--flock-card"]).toBe(modernPreset.tokens["--flock-card"]);
	});

	it("returns the classic preset when requested", () => {
		const tokens = resolveTheme({ preset: "classic" });
		expect(tokens["--flock-primary"]).toBe(
			classicPreset.tokens["--flock-primary"],
		);
	});

	it("CSS var on :root beats the preset", () => {
		document.documentElement.style.setProperty("--flock-primary", "#abcdef");
		const tokens = resolveTheme({ preset: "modern" });
		expect(tokens["--flock-primary"]).toBe("#abcdef");
		// Other tokens still come from the preset
		expect(tokens["--flock-card"]).toBe(modernPreset.tokens["--flock-card"]);
	});

	it("hub theme JSON beats the preset", () => {
		const tokens = resolveTheme({
			preset: "modern",
			hubThemeJson: { tokens: { "--flock-primary": "#11aa22" } },
		});
		expect(tokens["--flock-primary"]).toBe("#11aa22");
	});

	it("CSS var on :root beats hub theme JSON", () => {
		document.documentElement.style.setProperty("--flock-primary", "#001122");
		const tokens = resolveTheme({
			preset: "modern",
			hubThemeJson: { tokens: { "--flock-primary": "#aabbcc" } },
		});
		expect(tokens["--flock-primary"]).toBe("#001122");
	});

	it("hub theme cache is consulted when no explicit hubThemeJson is passed", () => {
		writeHubThemeToCache("org_42", {
			tokens: { "--flock-primary": "#f0f0f0" },
		});
		const tokens = resolveTheme({ preset: "modern", orgId: "org_42" });
		expect(tokens["--flock-primary"]).toBe("#f0f0f0");
	});

	it("explicit hubThemeJson refreshes the cache for the org", () => {
		resolveTheme({
			preset: "modern",
			orgId: "org_writeback",
			hubThemeJson: { tokens: { "--flock-primary": "#cafecafe" } },
		});
		expect(
			readHubThemeFromCache("org_writeback")?.tokens?.["--flock-primary"],
		).toBe("#cafecafe");
	});

	it("ignores non-flock tokens from hub JSON", () => {
		const tokens = resolveTheme({
			preset: "modern",
			hubThemeJson: {
				tokens: {
					"--flock-primary": "#aa11bb",
					"--evil-token": "rm -rf /",
				} as Record<string, string>,
			},
		});
		expect(tokens["--flock-primary"]).toBe("#aa11bb");
		expect(tokens["--evil-token"]).toBeUndefined();
	});

	it("'auto' preset derives primary from <meta name='theme-color'>", () => {
		const meta = document.createElement("meta");
		meta.setAttribute("name", "theme-color");
		meta.setAttribute("content", "#abcabc");
		document.head.appendChild(meta);
		const tokens = resolveTheme({ preset: "auto" });
		expect(tokens["--flock-primary"]).toBe("#abcabc");
	});

	it("'auto' preset falls through to modern for tokens it cannot derive", () => {
		const tokens = resolveTheme({ preset: "auto" });
		// No meta tag, no dark mode → should match modern
		expect(tokens["--flock-card"]).toBe(modernPreset.tokens["--flock-card"]);
	});
});

describe("buildAutoPreset", () => {
	beforeEach(() => {
		for (const m of document.head.querySelectorAll(
			'meta[name="theme-color"]',
		)) {
			m.remove();
		}
	});

	it("falls through to modern when no meta tag is present", () => {
		const p = buildAutoPreset();
		expect(p.tokens["--flock-card"]).toBe(modernPreset.tokens["--flock-card"]);
	});

	it("uses the meta theme-color as both primary and hero", () => {
		const meta = document.createElement("meta");
		meta.setAttribute("name", "theme-color");
		meta.setAttribute("content", "#123456");
		document.head.appendChild(meta);
		const p = buildAutoPreset();
		expect(p.tokens["--flock-primary"]).toBe("#123456");
		expect(p.tokens["--flock-hero-gradient"]).toBe("#123456");
	});
});

describe("autoPreset (live tokens getter)", () => {
	beforeEach(() => {
		for (const m of document.head.querySelectorAll(
			'meta[name="theme-color"]',
		)) {
			m.remove();
		}
	});

	it("re-reads the host page on every access", () => {
		const before = autoPreset.tokens["--flock-primary"];
		expect(before).toBe(modernPreset.tokens["--flock-primary"]); // fallback

		const meta = document.createElement("meta");
		meta.setAttribute("name", "theme-color");
		meta.setAttribute("content", "#deadbe");
		document.head.appendChild(meta);

		const after = autoPreset.tokens["--flock-primary"];
		expect(after).toBe("#deadbe");
	});
});

describe("tokensToCssRule", () => {
	it("produces a CSS-rule body with each decl ending in ;", () => {
		const rule = tokensToCssRule({
			"--flock-primary": "#000",
			"--flock-radius": "8px",
		});
		expect(rule).toContain("--flock-primary: #000;");
		expect(rule).toContain("--flock-radius: 8px;");
	});
});
