/**
 * Unit tests for the CDN-host environment detection + cross-mismatch
 * enforcement. These do not exercise the `<flock-donate>` shell — that
 * has its own integration tests; here we lock down the pure detection
 * + assertion functions in isolation so a bundler change can't silently
 * regress the live/sandbox boundary.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	assertKeyMatchesEmbedEnvironment,
	classifyScriptUrl,
	detectEmbedEnvironment,
	type EmbedEnvironment,
	LIVE_CDN_SCRIPT_URL,
	SANDBOX_CDN_SCRIPT_URL,
} from "./sdk-environment";

describe("classifyScriptUrl", () => {
	it("classifies the live CDN", () => {
		expect(classifyScriptUrl(LIVE_CDN_SCRIPT_URL)).toBe("live");
		expect(classifyScriptUrl("https://payments.1stflock.com/v1.js")).toBe(
			"live",
		);
		expect(
			classifyScriptUrl("https://payments.1stflock.com/v1.js?cb=abc"),
		).toBe("live");
	});

	it("classifies the sandbox CDN", () => {
		expect(classifyScriptUrl(SANDBOX_CDN_SCRIPT_URL)).toBe("sandbox");
		expect(
			classifyScriptUrl("https://sandbox.payments.1stflock.com/v1.js?build=42"),
		).toBe("sandbox");
	});

	it("returns 'unknown' for legacy embed.1stflock.com", () => {
		expect(classifyScriptUrl("https://embed.1stflock.com/v1.js")).toBe(
			"unknown",
		);
	});

	it("returns 'unknown' for localhost dev", () => {
		expect(classifyScriptUrl("http://localhost:5173/dist/index.iife.js")).toBe(
			"unknown",
		);
	});

	it("returns 'unknown' for custom dev hosts", () => {
		expect(classifyScriptUrl("https://my-staging.example.com/v1.js")).toBe(
			"unknown",
		);
	});

	it("returns 'unknown' for null/empty/un-parseable URLs", () => {
		expect(classifyScriptUrl(null)).toBe("unknown");
		expect(classifyScriptUrl("")).toBe("unknown");
		expect(classifyScriptUrl("not a url")).toBe("unknown");
	});

	it("does NOT match a host that just contains 'payments' as a substring", () => {
		// Tightening the prefix check: `evilpayments.example` must
		// remain "unknown" — this stops a malicious page from spoofing
		// the live host by registering a similar-looking domain.
		expect(classifyScriptUrl("https://evilpayments.example/v1.js")).toBe(
			"unknown",
		);
	});
});

describe("detectEmbedEnvironment — import.meta.url branch", () => {
	// `document.currentScript` is null in vitest (we're not loading via a
	// <script> tag), which lets us exercise the import.meta.url fallback
	// directly.

	it("classifies the live CDN from an ESM bundle URL", () => {
		expect(detectEmbedEnvironment("https://payments.1stflock.com/v1.js")).toBe(
			"live",
		);
	});

	it("classifies the sandbox CDN from an ESM bundle URL", () => {
		expect(
			detectEmbedEnvironment("https://sandbox.payments.1stflock.com/v1.js"),
		).toBe("sandbox");
	});

	it("falls back to 'unknown' for the legacy embed host", () => {
		expect(detectEmbedEnvironment("https://embed.1stflock.com/v1.js")).toBe(
			"unknown",
		);
	});

	it("returns 'unknown' when no URL hint is supplied", () => {
		expect(detectEmbedEnvironment()).toBe("unknown");
		expect(detectEmbedEnvironment(undefined)).toBe("unknown");
	});
});

describe("detectEmbedEnvironment — document.currentScript branch", () => {
	let restoreCurrentScript: (() => void) | null = null;

	function stubCurrentScript(src: string): void {
		// happy-dom resolves `document.currentScript` off the document
		// instance (not Document.prototype), so we install the override
		// directly on the instance and capture the original descriptor
		// (if any) for restoration. The `configurable: true` flag is
		// required because the property may already exist with a
		// natively-installed accessor.
		const original = Object.getOwnPropertyDescriptor(document, "currentScript");
		Object.defineProperty(document, "currentScript", {
			configurable: true,
			get: () => ({ src }),
		});
		restoreCurrentScript = () => {
			if (original) {
				Object.defineProperty(document, "currentScript", original);
			} else {
				// No natural descriptor — re-install a null getter so the
				// IIFE branch in detectEmbedEnvironment gracefully falls
				// through to the importMetaUrl path on subsequent tests.
				Object.defineProperty(document, "currentScript", {
					configurable: true,
					get: () => null,
				});
			}
		};
	}

	beforeEach(() => {
		restoreCurrentScript = null;
	});

	afterEach(() => {
		restoreCurrentScript?.();
		restoreCurrentScript = null;
	});

	it("classifies the live CDN from a <script src> URL", () => {
		stubCurrentScript("https://payments.1stflock.com/v1.js");
		expect(detectEmbedEnvironment()).toBe("live");
	});

	it("classifies the sandbox CDN from a <script src> URL", () => {
		stubCurrentScript("https://sandbox.payments.1stflock.com/v1.js");
		expect(detectEmbedEnvironment()).toBe("sandbox");
	});

	it("prefers <script src> over the import.meta.url fallback", () => {
		stubCurrentScript("https://payments.1stflock.com/v1.js");
		// Pass a *sandbox* import.meta hint — the script tag should win.
		expect(
			detectEmbedEnvironment("https://sandbox.payments.1stflock.com/v1.js"),
		).toBe("live");
	});

	it("falls back to import.meta.url when the script tag is on the legacy host", () => {
		stubCurrentScript("https://embed.1stflock.com/v1.js");
		expect(detectEmbedEnvironment("https://payments.1stflock.com/v1.js")).toBe(
			"live",
		);
	});
});

describe("assertKeyMatchesEmbedEnvironment", () => {
	const cases: Array<{
		env: EmbedEnvironment;
		key: string;
		throws: boolean;
		expectMessage?: RegExp;
	}> = [
		{ env: "live", key: "pk_live_abc", throws: false },
		{
			env: "live",
			key: "pk_test_abc",
			throws: true,
			expectMessage: /sandbox/i,
		},
		{ env: "sandbox", key: "pk_test_abc", throws: false },
		{
			env: "sandbox",
			key: "pk_live_abc",
			throws: true,
			expectMessage: /live/i,
		},
		{ env: "unknown", key: "pk_live_abc", throws: false },
		{ env: "unknown", key: "pk_test_abc", throws: false },
	];

	it.each(cases)(
		"env=$env key=$key throws=$throws",
		({ env, key, throws, expectMessage }) => {
			if (throws) {
				expect(() => assertKeyMatchesEmbedEnvironment(env, key)).toThrow(
					expectMessage,
				);
			} else {
				expect(() => assertKeyMatchesEmbedEnvironment(env, key)).not.toThrow();
			}
		},
	);

	it("throws when the publishable key is empty (regardless of env)", () => {
		for (const env of ["live", "sandbox", "unknown"] as const) {
			expect(() => assertKeyMatchesEmbedEnvironment(env, "")).toThrow(
				/publishable-key/,
			);
		}
	});

	it("live cross-mismatch points the caller at the sandbox CDN URL", () => {
		expect(() =>
			assertKeyMatchesEmbedEnvironment("live", "pk_test_xxx"),
		).toThrow(/sandbox\.payments\.1stflock\.com/);
	});

	it("sandbox cross-mismatch points the caller at the live CDN URL", () => {
		expect(() =>
			assertKeyMatchesEmbedEnvironment("sandbox", "pk_live_xxx"),
		).toThrow(/payments\.1stflock\.com\/v1\.js/);
	});
});

describe("detectEmbedEnvironment — script tags when currentScript is empty", () => {
	const added: HTMLScriptElement[] = [];
	function addScript(src: string, type?: string): void {
		const el = document.createElement("script");
		if (type) el.type = type;
		// Not executed by the test DOM; only its src attribute is read.
		el.setAttribute("src", src);
		document.head.appendChild(el);
		added.push(el);
	}
	afterEach(() => {
		for (const el of added.splice(0)) el.remove();
	});

	it("finds the live CDN from a type=module script tag", () => {
		addScript("https://payments.1stflock.com/v1.js", "module");
		expect(detectEmbedEnvironment()).toBe("live");
	});

	it("finds the sandbox CDN from a classic script tag", () => {
		addScript("https://sandbox.payments.1stflock.com/v1.js");
		expect(detectEmbedEnvironment()).toBe("sandbox");
	});

	it("is unknown when the page names both CDNs", () => {
		addScript("https://payments.1stflock.com/v1.js");
		addScript("https://sandbox.payments.1stflock.com/v1.js");
		expect(detectEmbedEnvironment()).toBe("unknown");
	});

	it("ignores other hosts that merely start with payments.", () => {
		addScript("https://payments.mychurch.org/v1.js");
		addScript("https://payments.1stflock.com.evil.example/v1.js");
		expect(detectEmbedEnvironment()).toBe("unknown");
	});
});

describe("classifyScriptUrl — exact hosts", () => {
	it.each([
		["https://payments.mychurch.org/v1.js", "unknown"],
		["https://sandbox.payments.example.com/v1.js", "unknown"],
		["https://payments.1stflock.com.evil.example/v1.js", "unknown"],
		["https://PAYMENTS.1stflock.com/v1.js", "live"],
	])("%s -> %s", (url, env) => {
		expect(classifyScriptUrl(url)).toBe(env);
	});
});
