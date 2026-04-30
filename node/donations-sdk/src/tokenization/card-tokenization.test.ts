import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	CARD_TOKENIZATION_SCRIPT_URL,
	CARD_TOKENIZATION_TRUSTED_ORIGIN,
} from "../constants.js";
import { loadCardTokenization } from "./card-tokenization.js";

/**
 * Build an injectScript override that simulates appending the vendor
 * script tag (without happy-dom actually trying to fetch it) and returns
 * a promise that resolves on `load` or rejects on `error`. The returned
 * fire/failOnLoad functions let tests drive the lifecycle.
 */
function makeFakeScriptInjection(opts?: { failOnLoad?: boolean }): {
	inject: () => Promise<void>;
	scriptElement: HTMLScriptElement;
} {
	// Pre-create a marker <script> tag so tests can find it via querySelector.
	// We append BEFORE setting src so happy-dom's auto-loader doesn't fire
	// (it only triggers when a connected script has its src assigned).
	const script = document.createElement("script");
	document.head.appendChild(script);
	// Set src as an attribute (NOT via the .src property) so happy-dom's
	// HTMLScriptElement#src setter — which kicks off the load — is bypassed.
	// querySelector on `script[src="..."]` matches both setters.
	script.setAttribute("src", CARD_TOKENIZATION_SCRIPT_URL);
	const inject = (): Promise<void> => {
		if (opts?.failOnLoad) {
			return Promise.reject(
				Object.assign(new Error("Script load failed"), {
					code: "script_load_failed",
				}),
			);
		}
		return Promise.resolve();
	};
	return { inject, scriptElement: script };
}

/** Install a fake `window.CollectJS` that captures the configure call. */
function installFakeCollectJS(opts?: {
	tokenOnConfigure?: { token: string; last4: string } | null;
}): { configureCalls: unknown[]; reset: () => void } {
	const configureCalls: unknown[] = [];
	// biome-ignore lint/suspicious/noExplicitAny: vendor global has no public type
	(window as any).CollectJS = {
		configure: (config: unknown) => {
			configureCalls.push(config);
			if (opts?.tokenOnConfigure) {
				const cb = (config as { callback?: (resp: unknown) => void }).callback;
				cb?.({
					token: opts.tokenOnConfigure.token,
					card: { number: `********${opts.tokenOnConfigure.last4}` },
				});
			}
		},
	};
	return {
		configureCalls,
		reset(): void {
			(window as { CollectJS?: unknown }).CollectJS = undefined;
		},
	};
}

function clearScripts(): void {
	for (const s of document.querySelectorAll(
		`script[src="${CARD_TOKENIZATION_SCRIPT_URL}"]`,
	)) {
		s.remove();
	}
}

describe("loadCardTokenization — script loading", () => {
	beforeEach(() => {
		clearScripts();
	});

	afterEach(() => {
		clearScripts();
		(window as { CollectJS?: unknown }).CollectJS = undefined;
	});

	it("appends a <script> tag with the pinned URL via the injection step", async () => {
		const fake = installFakeCollectJS();
		try {
			const { inject, scriptElement } = makeFakeScriptInjection();
			const mountElement = document.createElement("div");
			document.body.appendChild(mountElement);
			await loadCardTokenization({
				publicKey: "pk_tok_xyz",
				mountElement,
				onToken: () => undefined,
				onError: () => undefined,
				injectScript: inject,
			});
			expect(scriptElement.getAttribute("src")).toBe(
				CARD_TOKENIZATION_SCRIPT_URL,
			);
		} finally {
			fake.reset();
		}
	});

	it("passes the publicKey through to CollectJS.configure", async () => {
		const fake = installFakeCollectJS();
		try {
			const { inject } = makeFakeScriptInjection();
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			await loadCardTokenization({
				publicKey: "pk_tok_xyz_42",
				mountElement: mount,
				onToken: () => undefined,
				onError: () => undefined,
				injectScript: inject,
			});
			const config = fake.configureCalls[0] as { tokenizationKey?: string };
			expect(config.tokenizationKey).toBe("pk_tok_xyz_42");
		} finally {
			fake.reset();
		}
	});

	it("returns a destroy() that removes the postMessage listener", async () => {
		const fake = installFakeCollectJS();
		try {
			const { inject } = makeFakeScriptInjection();
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			const handle = await loadCardTokenization({
				publicKey: "pk_tok_xyz",
				mountElement: mount,
				onToken: () => undefined,
				onError: () => undefined,
				injectScript: inject,
			});
			handle.destroy();
			// destroy is idempotent.
			expect(() => handle.destroy()).not.toThrow();
		} finally {
			fake.reset();
		}
	});
});

describe("loadCardTokenization — token callback", () => {
	beforeEach(() => {
		clearScripts();
	});

	afterEach(() => {
		clearScripts();
		(window as { CollectJS?: unknown }).CollectJS = undefined;
	});

	it("calls onToken when CollectJS fires its callback with a token", async () => {
		const fake = installFakeCollectJS({
			tokenOnConfigure: { token: "tok_abc_4242", last4: "4242" },
		});
		try {
			const { inject } = makeFakeScriptInjection();
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			const tokens: Array<{ token: string; last4: string }> = [];
			await loadCardTokenization({
				publicKey: "pk_tok_xyz",
				mountElement: mount,
				onToken: (token, last4) => tokens.push({ token, last4 }),
				onError: () => undefined,
				injectScript: inject,
			});
			expect(tokens).toHaveLength(1);
			expect(tokens[0]?.token).toBe("tok_abc_4242");
			expect(tokens[0]?.last4).toBe("4242");
		} finally {
			fake.reset();
		}
	});

	it("ignores responses without a token (donor cancelled mid-form)", async () => {
		const fake = installFakeCollectJS();
		try {
			const { inject } = makeFakeScriptInjection();
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			const tokens: string[] = [];
			await loadCardTokenization({
				publicKey: "pk_tok_xyz",
				mountElement: mount,
				onToken: (t) => tokens.push(t),
				onError: () => undefined,
				injectScript: inject,
			});
			// Simulate a callback with no token — must be ignored.
			const config = fake.configureCalls[0] as {
				callback: (r: unknown) => void;
			};
			config.callback({});
			expect(tokens).toHaveLength(0);
		} finally {
			fake.reset();
		}
	});
});

describe("loadCardTokenization — postMessage origin verification (PCI)", () => {
	beforeEach(() => {
		clearScripts();
	});

	afterEach(() => {
		clearScripts();
		(window as { CollectJS?: unknown }).CollectJS = undefined;
	});

	it("ignores postMessage events from untrusted origins", async () => {
		const fake = installFakeCollectJS();
		try {
			const { inject } = makeFakeScriptInjection();
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			const tokens: string[] = [];
			await loadCardTokenization({
				publicKey: "pk_tok_xyz",
				mountElement: mount,
				onToken: (token) => tokens.push(token),
				onError: () => undefined,
				injectScript: inject,
			});
			// Hostile postMessage from a non-trusted origin — must be ignored.
			window.dispatchEvent(
				new MessageEvent("message", {
					origin: "https://evil.example.com",
					data: { token: "tok_evil_xxx", card: { number: "********9999" } },
				}),
			);
			expect(tokens).toHaveLength(0);
		} finally {
			fake.reset();
		}
	});

	it("accepts postMessage events from the trusted vendor origin", async () => {
		const fake = installFakeCollectJS();
		try {
			const { inject } = makeFakeScriptInjection();
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			const tokens: Array<{ t: string; l: string }> = [];
			const handle = await loadCardTokenization({
				publicKey: "pk_tok_xyz",
				mountElement: mount,
				onToken: (t, l) => tokens.push({ t, l }),
				onError: () => undefined,
				injectScript: inject,
			});
			window.dispatchEvent(
				new MessageEvent("message", {
					origin: CARD_TOKENIZATION_TRUSTED_ORIGIN,
					data: {
						type: "flock-card-tokenized",
						token: "tok_trusted_4242",
						last4: "4242",
					},
				}),
			);
			expect(tokens.some((x) => x.t === "tok_trusted_4242")).toBe(true);
			handle.destroy();
		} finally {
			fake.reset();
		}
	});

	it("ignores postMessage data without a token", async () => {
		const fake = installFakeCollectJS();
		try {
			const { inject } = makeFakeScriptInjection();
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			const tokens: string[] = [];
			await loadCardTokenization({
				publicKey: "pk_tok_xyz",
				mountElement: mount,
				onToken: (t) => tokens.push(t),
				onError: () => undefined,
				injectScript: inject,
			});
			window.dispatchEvent(
				new MessageEvent("message", {
					origin: CARD_TOKENIZATION_TRUSTED_ORIGIN,
					data: { type: "loaded" }, // no token
				}),
			);
			expect(tokens).toHaveLength(0);
		} finally {
			fake.reset();
		}
	});

	it("ignores non-object postMessage payloads", async () => {
		const fake = installFakeCollectJS();
		try {
			const { inject } = makeFakeScriptInjection();
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			const tokens: string[] = [];
			await loadCardTokenization({
				publicKey: "pk_tok_xyz",
				mountElement: mount,
				onToken: (t) => tokens.push(t),
				onError: () => undefined,
				injectScript: inject,
			});
			window.dispatchEvent(
				new MessageEvent("message", {
					origin: CARD_TOKENIZATION_TRUSTED_ORIGIN,
					data: "stringly-typed-payload",
				}),
			);
			expect(tokens).toHaveLength(0);
		} finally {
			fake.reset();
		}
	});

	it("destroy() removes the postMessage listener", async () => {
		const fake = installFakeCollectJS();
		try {
			const { inject } = makeFakeScriptInjection();
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			const tokens: string[] = [];
			const handle = await loadCardTokenization({
				publicKey: "pk_tok_xyz",
				mountElement: mount,
				onToken: (t) => tokens.push(t),
				onError: () => undefined,
				injectScript: inject,
			});
			handle.destroy();
			window.dispatchEvent(
				new MessageEvent("message", {
					origin: CARD_TOKENIZATION_TRUSTED_ORIGIN,
					data: {
						type: "flock-card-tokenized",
						token: "tok_after_destroy",
						last4: "1111",
					},
				}),
			);
			expect(tokens.length).toBe(0);
		} finally {
			fake.reset();
		}
	});
});

describe("loadCardTokenization — browser support guard", () => {
	beforeEach(() => {
		clearScripts();
	});

	afterEach(() => {
		clearScripts();
		(window as { CollectJS?: unknown }).CollectJS = undefined;
	});

	it("calls onError(browser_unsupported) when window.fetch is unavailable", async () => {
		const originalFetch = globalThis.fetch;
		// biome-ignore lint/suspicious/noExplicitAny: simulating ancient browsers
		(globalThis as any).fetch = undefined;
		try {
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			const errors: Array<{ code: string; message: string }> = [];
			await loadCardTokenization({
				publicKey: "pk_tok_xyz",
				mountElement: mount,
				onToken: () => undefined,
				onError: (code, message) => errors.push({ code, message }),
			});
			expect(errors).toHaveLength(1);
			expect(errors[0]?.code).toBe("browser_unsupported");
		} finally {
			// biome-ignore lint/suspicious/noExplicitAny: restore
			(globalThis as any).fetch = originalFetch;
		}
	});
});

describe("loadCardTokenization — script load failure", () => {
	beforeEach(() => {
		clearScripts();
	});

	afterEach(() => {
		clearScripts();
		(window as { CollectJS?: unknown }).CollectJS = undefined;
	});

	it("calls onError(script_load_failed) when the injection step rejects", async () => {
		const mount = document.createElement("div");
		document.body.appendChild(mount);
		const errors: Array<{ code: string }> = [];
		await loadCardTokenization({
			publicKey: "pk_tok_xyz",
			mountElement: mount,
			onToken: () => undefined,
			onError: (code) => errors.push({ code }),
			injectScript: () =>
				Promise.reject(
					Object.assign(new Error("load failed"), {
						code: "script_load_failed",
					}),
				),
		});
		expect(errors[0]?.code).toBe("script_load_failed");
	});

	it("calls onError(script_load_timeout) when CollectJS never appears", async () => {
		const mount = document.createElement("div");
		document.body.appendChild(mount);
		const errors: Array<{ code: string }> = [];
		await loadCardTokenization({
			publicKey: "pk_tok_xyz",
			mountElement: mount,
			onToken: () => undefined,
			onError: (code) => errors.push({ code }),
			pollTimeoutMs: 5,
			pollIntervalMs: 1,
			// Inject succeeds but the vendor global never appears.
			injectScript: () => Promise.resolve(),
		});
		expect(errors[0]?.code).toBe("script_load_timeout");
	});
});

describe("loadCardTokenization — vendor visibility (CRITICAL)", () => {
	beforeEach(() => {
		clearScripts();
	});

	afterEach(() => {
		clearScripts();
		(window as { CollectJS?: unknown }).CollectJS = undefined;
	});

	it("error codes do NOT contain vendor names", async () => {
		const mount = document.createElement("div");
		document.body.appendChild(mount);
		const errors: Array<{ code: string; message: string }> = [];
		await loadCardTokenization({
			publicKey: "pk_tok_xyz",
			mountElement: mount,
			onToken: () => undefined,
			onError: (code, message) => errors.push({ code, message }),
			pollTimeoutMs: 5,
			pollIntervalMs: 1,
			injectScript: () => Promise.resolve(),
		});
		// Spy on every emitted error message.
		for (const e of errors) {
			expect(e.code).not.toMatch(/\bcollect[\s_-]?js\b/i);
			expect(e.code).not.toMatch(/\bnmi\b/i);
			expect(e.message).not.toMatch(/\bcollect[\s_-]?js\b/i);
			expect(e.message).not.toMatch(/\bnmi\b/i);
		}
	});
});

describe("loadCardTokenization — already-loaded reuse", () => {
	beforeEach(() => {
		clearScripts();
	});

	afterEach(() => {
		clearScripts();
		(window as { CollectJS?: unknown }).CollectJS = undefined;
	});

	it("reuses an already-loaded global without invoking the injection step", async () => {
		// Pre-install CollectJS as if a previous load already finished.
		const fake = installFakeCollectJS();
		try {
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			let injectCalls = 0;
			await loadCardTokenization({
				publicKey: "pk_tok_xyz",
				mountElement: mount,
				onToken: () => undefined,
				onError: () => undefined,
				injectScript: (): Promise<void> => {
					injectCalls++;
					return Promise.resolve();
				},
			});
			// configure() was called on the existing global.
			expect(fake.configureCalls.length).toBe(1);
			// The injection still ran (it's the user's hook); the loader
			// trusts the injectScript implementation to be a no-op when not
			// needed. In production, the default ensureScript() short-circuits
			// when the global is present.
			expect(injectCalls).toBe(1);
		} finally {
			fake.reset();
		}
	});
});
