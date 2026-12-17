/**
 * Unit tests for the v1.2.0 `<flock-donate>` Lit shell.
 *
 * v1.2.0 architecture (see `flock-donate.ts` header): the element is a
 * thin Lit shell that mounts the SAME React `DonationFlow` from
 * `@1st-flock/donations` that the public donate page uses. This file
 * tests ONLY the shell: attributes, validation, lifecycle, the React-
 * mount handoff, and the prod-safety logic for `apiBaseUrl`. The React
 * tree itself is mocked — its behavior is tested in `@1st-flock/donations`
 * and end-to-end in Playwright. Tokenization, fund picking, step
 * routing, and theming live entirely on the React side now.
 */

import type { Mock, MockInstance } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EmbedConfig } from "./api/backend-client.js";
import type { MountedFlow, MountOptions } from "./react-mount.js";

type FetchSpy = MockInstance<typeof globalThis.fetch>;

// vi.mock is hoisted above imports — by the time `./flock-donate.js`
// loads (a few lines down), the React mount + styles injector are
// already mocked.
vi.mock("./react-mount.js", async () => {
	const actual =
		await vi.importActual<typeof import("./react-mount.js")>(
			"./react-mount.js",
		);
	return {
		...actual,
		mountDonationFlow: vi.fn(),
	};
});

vi.mock("./styles-injector.js", () => ({
	ensureStylesheetInjected: vi.fn(),
}));

import { FlockDonate } from "./flock-donate.js";
import { mountDonationFlow } from "./react-mount.js";
import { ensureStylesheetInjected } from "./styles-injector.js";

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

const mockedMountDonationFlow = mountDonationFlow as unknown as Mock<
	(opts: MountOptions) => MountedFlow
>;
const mockedEnsureStylesheetInjected =
	ensureStylesheetInjected as unknown as Mock<() => void>;

/** Make a fresh `MountedFlow` stub. Vitest mocks each call. */
function makeMountedFlow(): MountedFlow {
	return {
		root: { unmount: vi.fn() } as unknown as MountedFlow["root"],
		update: vi.fn(),
		unmount: vi.fn(),
	};
}

/** A minimal but realistic EmbedConfig fixture. Shapes mirror openapi.yaml. */
function makeEmbedConfig(overrides: Partial<EmbedConfig> = {}): EmbedConfig {
	return {
		organization: { id: "org_test_1", name: "Test Church" },
		theme: { primary_color: "#16a34a" },
		theme_json: null,
		suggested_amounts_cents: [500, 2500, 10000],
		frequencies: ["one_time", "weekly", "monthly", "annual"],
		funds: [
			{ id: "fund_general", name: "General", is_default: true },
			{ id: "fund_building", name: "Building", is_default: false },
		],
		rates: {
			card_pct: 0.029,
			card_fixed_cents: 30,
			ach_pct: 0.008,
			ach_fixed_cents: 0,
			ach_cap_cents: 500,
		},
		card_tokenization_public_key: "pk_tok_xxx",
		tax: { ein: null, deductible: true },
		...overrides,
	};
}

let fetchSpy: FetchSpy;

function mockFetchError(status: number, body: unknown = {}): void {
	fetchSpy.mockResolvedValueOnce(
		new Response(JSON.stringify(body), {
			status,
			headers: { "Content-Type": "application/json" },
		}),
	);
}

/**
 * Mount a `<flock-donate>` element with the given attributes and wait for
 * Lit's first render cycle. Note: the async backend init is still in flight
 * after this resolves — use `waitForMount` to wait for the React mount call.
 */
async function mount(
	attrs: Record<string, string> = { "publishable-key": "pk_test_abc" },
): Promise<FlockDonate> {
	const el = document.createElement("flock-donate") as FlockDonate;
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	document.body.appendChild(el);
	await el.updateComplete;
	return el;
}

/**
 * Wait for `mountDonationFlow` to be called. Used after a `mount()` (or after
 * an attribute change that triggers a re-mount) to let the async getConfig
 * promise resolve.
 *
 * Yields microtasks after detecting the call so that
 * `_loadConfigAndMount().finally(...)` runs and clears `_initInFlight`,
 * leaving the element idle before the test's next step.
 */
async function waitForMount(call = 1): Promise<MountOptions> {
	await vi.waitFor(() => {
		expect(mockedMountDonationFlow).toHaveBeenCalledTimes(call);
	});
	// Yield a full tick so `_loadConfigAndMount().finally(...)` fires and
	// clears `_initInFlight` before the test's next step.
	await new Promise((r) => setTimeout(r, 0));
	const opts = mockedMountDonationFlow.mock.calls[call - 1]?.[0];
	if (!opts) throw new Error(`mountDonationFlow call #${call} not recorded`);
	return opts;
}

function cleanupAll(): void {
	for (const e of document.body.querySelectorAll("flock-donate")) e.remove();
}

// Each test gets a fresh fetch mock that returns a NEW OK config Response
// per call. We use `mockImplementation` (not `mockResolvedValue`) because
// a Response body is a one-shot stream — re-using the same Response across
// requests would throw on the second `.json()` consumption, which would
// trip the error-placeholder branch and make tests that re-mount via
// publishable-key change spuriously fail. Tests that need a different
// response (error path, never-resolving fetch) override via
// `fetchSpy.mockReset()` + their own setup.
beforeEach(() => {
	cleanupAll();
	mockedMountDonationFlow.mockReset();
	mockedMountDonationFlow.mockImplementation(() => makeMountedFlow());
	mockedEnsureStylesheetInjected.mockReset();
	fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
		Promise.resolve(
			new Response(JSON.stringify(makeEmbedConfig()), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		),
	);
});

afterEach(() => {
	cleanupAll();
	fetchSpy?.mockRestore();
});

// ---------------------------------------------------------------------------
// Registration & defaults
// ---------------------------------------------------------------------------

describe("<flock-donate> — registration & defaults", () => {
	it("registers the custom element", () => {
		expect(customElements.get("flock-donate")).toBeDefined();
	});

	it("instantiates as FlockDonate", async () => {
		const el = await mount();
		expect(el).toBeInstanceOf(FlockDonate);
	});

	it("uses light DOM (no shadow root)", async () => {
		// v1.2.0: createRenderRoot returns `this` so React + Tailwind
		// utilities + radix portals + Plaid Link all work natively
		// without the shadow-DOM workarounds the v1.1 architecture
		// needed.
		const el = await mount();
		expect(el.shadowRoot).toBeNull();
	});

	it("declares all 18 attributes with the correct defaults", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc" });
		expect(el.publishableKey).toBe("pk_test_abc");
		expect(el.mode).toBe("inline");
		expect(el.triggerLabel).toBe("Give");
		expect(el.funds).toBeNull();
		expect(el.defaultFund).toBeNull();
		// One-time only: frequency defaults to (and is clamped to) "one-time".
		expect(el.frequency).toBe("one-time");
		expect(el.defaultFrequency).toBe("one-time");
		expect(el.coverFees).toBe(true);
		// `recurring` is still parsed for back-compat but is ignored.
		expect(el.recurring).toBe(true);
		expect(el.theme).toBe("auto");
		expect(el.successMode).toBe("inline");
		expect(el.successUrl).toBeNull();
		expect(el.suggestedAmounts).toBeNull();
		expect(el.minAmount).toBe(1);
		expect(el.maxAmount).toBeNull();
		expect(el.language).toBe("en");
		expect(el.dataNoAnalytics).toBe(false);
		expect(el.themeColor).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// Attribute parsing
// ---------------------------------------------------------------------------

describe("<flock-donate> — attribute parsing", () => {
	it("parses comma-list attributes verbatim", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			funds: "general,building,missions",
			"suggested-amounts": "10,25,50,100",
		});
		expect(el.funds).toBe("general,building,missions");
		expect(el.suggestedAmounts).toBe("10,25,50,100");
	});

	it("treats an explicit empty `funds` attr as 'hide picker'", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc", funds: "" });
		expect(el.funds).toBe("");
	});

	it("parses min-amount / max-amount as numbers", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			"min-amount": "5",
			"max-amount": "10000",
		});
		expect(el.minAmount).toBe(5);
		expect(el.maxAmount).toBe(10000);
	});

	it("treats cover-fees='false' as false (spec-defined string literal)", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			"cover-fees": "false",
		});
		expect(el.coverFees).toBe(false);
	});

	it("clamps `frequency` to 'one-time' (embed is one-time only)", async () => {
		// Back-compat: v1 pages passed comma lists like "one-time,monthly".
		// The attribute is still accepted, but recurring tokens are never
		// forwarded — every parsed value clamps to "one-time".
		const el = await mount({
			"publishable-key": "pk_test_abc",
			frequency: "one-time,weekly,monthly,annual",
		});
		expect(el.frequency).toBe("one-time");
	});

	it("clamps `default-frequency` to 'one-time' (embed is one-time only)", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			"default-frequency": "monthly",
		});
		expect(el.defaultFrequency).toBe("one-time");
	});

	it("still parses recurring='false' (deprecated attribute, ignored)", async () => {
		// The attribute is accepted for back-compat but never consumed —
		// it cannot re-enable recurring giving (the embed is one-time only).
		const el = await mount({
			"publishable-key": "pk_test_abc",
			recurring: "false",
		});
		expect(el.recurring).toBe(false);
	});

	it("treats data-no-analytics presence as true", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			"data-no-analytics": "",
		});
		expect(el.dataNoAnalytics).toBe(true);
	});

	it("parses theme-color verbatim (hex or otherwise — let React validate)", async () => {
		const el = await mount({
			"publishable-key": "pk_test_abc",
			"theme-color": "#1e3a8a",
		});
		expect(el.themeColor).toBe("#1e3a8a");
	});

	it("language defaults to en when not set", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc" });
		expect(el.language).toBe("en");
	});
});

// ---------------------------------------------------------------------------
// publishable-key validation
// ---------------------------------------------------------------------------

describe("<flock-donate> — amount bounds reach the form", () => {
	it("passes min-amount and max-amount to the mounted form", async () => {
		await mount({
			"publishable-key": "pk_test_abc",
			"min-amount": "10",
			"max-amount": "500",
		});
		const opts = await waitForMount();
		expect(opts.minAmount).toBe(10);
		expect(opts.maxAmount).toBe(500);
	});

	it("pushes a changed bound to the mounted form", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc" });
		await waitForMount();
		const flow = mockedMountDonationFlow.mock.results[0]?.value as {
			update: Mock;
		};
		el.setAttribute("max-amount", "250");
		await el.updateComplete;
		expect(flow.update).toHaveBeenCalledWith(
			expect.objectContaining({ maxAmount: 250 }),
		);
	});
});

describe("<flock-donate> — publishable-key validation", () => {
	it("logs an error when publishable-key is missing", async () => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = document.createElement("flock-donate") as FlockDonate;
		document.body.appendChild(el);
		await el.updateComplete;
		expect(spy).toHaveBeenCalledWith(
			expect.stringContaining("'publishable-key' attribute is required"),
		);
		spy.mockRestore();
	});

	it("logs an error when publishable-key is malformed", async () => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		await mount({ "publishable-key": "garbage" });
		expect(spy).toHaveBeenCalledWith(
			expect.stringContaining("not a valid pk_(live|test)_… key"),
		);
		spy.mockRestore();
	});

	it("does NOT log when publishable-key is well-formed", async () => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		await mount({ "publishable-key": "pk_live_xyz789" });
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
	});

	it("re-validates on attribute change", async () => {
		const el = await mount({ "publishable-key": "pk_live_xyz" });
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		el.setAttribute("publishable-key", "broken");
		await el.updateComplete;
		expect(spy).toHaveBeenCalled();
		spy.mockRestore();
	});

	it("never builds a backend client for an invalid key", async () => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		try {
			const el = await mount({ "publishable-key": "garbage" });
			expect(el.backendClient).toBeNull();
			// Nor does it attempt to mount the React tree.
			expect(mockedMountDonationFlow).not.toHaveBeenCalled();
		} finally {
			spy.mockRestore();
		}
	});
});

// ---------------------------------------------------------------------------
// CDN/key cross-mismatch enforcement
// ---------------------------------------------------------------------------

describe("<flock-donate> — CDN/key cross-mismatch enforcement", () => {
	let restoreCurrentScript: (() => void) | null = null;

	function stubCurrentScript(src: string): void {
		const original = Object.getOwnPropertyDescriptor(document, "currentScript");
		Object.defineProperty(document, "currentScript", {
			configurable: true,
			get: () => ({ src }),
		});
		restoreCurrentScript = () => {
			if (original) {
				Object.defineProperty(document, "currentScript", original);
			} else {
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

	it("logs a sandbox-routing error when a live SDK gets a pk_test_ key", async () => {
		stubCurrentScript("https://payments.1stflock.com/v1.js");
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = await mount({ "publishable-key": "pk_test_xxx" });
		expect(spy).toHaveBeenCalledWith(
			expect.stringMatching(/Live SDK cannot use test keys/i),
		);
		expect(el.sdkEnvironment).toBe("live");
		spy.mockRestore();
	});

	it("logs a live-routing error when a sandbox SDK gets a pk_live_ key", async () => {
		stubCurrentScript("https://sandbox.payments.1stflock.com/v1.js");
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = await mount({ "publishable-key": "pk_live_xxx" });
		expect(spy).toHaveBeenCalledWith(
			expect.stringMatching(/Sandbox SDK cannot use live keys/i),
		);
		expect(el.sdkEnvironment).toBe("sandbox");
		spy.mockRestore();
	});

	for (const [script, key] of [
		["https://payments.1stflock.com/v1.js", "pk_test_xxx"],
		["https://sandbox.payments.1stflock.com/v1.js", "pk_live_xxx"],
	] as const) {
		it(`refuses to mount ${key} from ${new URL(script).host}: no API call, no form, an error shown`, async () => {
			stubCurrentScript(script);
			const spy = vi
				.spyOn(console, "error")
				.mockImplementation(() => undefined);
			const el = await mount({ "publishable-key": key });
			await new Promise((r) => setTimeout(r, 0));
			expect(fetchSpy).not.toHaveBeenCalled();
			expect(mockedMountDonationFlow).not.toHaveBeenCalled();
			expect(el.backendClient).toBeNull();
			expect(el.querySelector(".flock-donate-error")?.textContent).toMatch(
				/cannot use (test|live) keys/i,
			);
			spy.mockRestore();
		});
	}

	it("refuses a mismatch when the bundle is a type=module script (no currentScript)", async () => {
		const tag = document.createElement("script");
		tag.type = "module";
		tag.setAttribute("src", "https://payments.1stflock.com/v1.js");
		document.head.appendChild(tag);
		try {
			const spy = vi
				.spyOn(console, "error")
				.mockImplementation(() => undefined);
			const el = await mount({ "publishable-key": "pk_test_xxx" });
			await new Promise((r) => setTimeout(r, 0));
			expect(el.sdkEnvironment).toBe("live");
			expect(fetchSpy).not.toHaveBeenCalled();
			expect(mockedMountDonationFlow).not.toHaveBeenCalled();
			// Removed and re-attached later: still refused.
			el.remove();
			document.body.appendChild(el);
			el.setAttribute("publishable-key", "pk_test_yyy");
			await el.updateComplete;
			await new Promise((r) => setTimeout(r, 0));
			expect(mockedMountDonationFlow).not.toHaveBeenCalled();
			spy.mockRestore();
		} finally {
			tag.remove();
		}
	});

	it("a switch to a mismatched key while the first load is in flight does not mount", async () => {
		stubCurrentScript("https://payments.1stflock.com/v1.js");
		let release: (() => void) | undefined;
		fetchSpy.mockReset();
		fetchSpy.mockImplementation(
			() =>
				new Promise<Response>((resolve) => {
					release = () =>
						resolve(
							new Response(JSON.stringify(makeEmbedConfig()), {
								status: 200,
								headers: { "Content-Type": "application/json" },
							}),
						);
				}),
		);
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = await mount({ "publishable-key": "pk_live_abc" });
		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
		el.setAttribute("publishable-key", "pk_test_abc");
		await el.updateComplete;
		release?.();
		await new Promise((r) => setTimeout(r, 20));
		expect(mockedMountDonationFlow).not.toHaveBeenCalled();
		expect(el.querySelector(".flock-donate-error")).not.toBeNull();
		spy.mockRestore();
	});

	it("mounts the form for a matching key + env", async () => {
		stubCurrentScript("https://payments.1stflock.com/v1.js");
		await mount({ "publishable-key": "pk_live_xyz" });
		await waitForMount();
		expect(fetchSpy).toHaveBeenCalled();
	});

	it("does NOT enforce cross-mismatch when loaded from a non-CDN host", async () => {
		stubCurrentScript("http://localhost:5173/dist/index.iife.js");
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = await mount({ "publishable-key": "pk_live_xxx" });
		expect(el.sdkEnvironment).toBe("unknown");
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
	});

	it("permits matching key + env (live CDN + pk_live_ key)", async () => {
		stubCurrentScript("https://payments.1stflock.com/v1.js");
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = await mount({ "publishable-key": "pk_live_xyz" });
		expect(el.sdkEnvironment).toBe("live");
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
	});

	it("permits matching key + env (sandbox CDN + pk_test_ key)", async () => {
		stubCurrentScript("https://sandbox.payments.1stflock.com/v1.js");
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const el = await mount({ "publishable-key": "pk_test_xyz" });
		expect(el.sdkEnvironment).toBe("sandbox");
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
	});
});

// ---------------------------------------------------------------------------
// Backend client construction
// ---------------------------------------------------------------------------

describe("<flock-donate> — backend wiring", () => {
	it("constructs a backend client synchronously when the key is valid", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc" });
		// The backend client is constructed in connectedCallback before
		// the first updateComplete resolves; available immediately.
		expect(el.backendClient).not.toBeNull();
	});

	it("exposes the embed config on the element after it loads", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc" });
		await waitForMount();
		expect(el.embedConfig).not.toBeNull();
		expect(el.embedConfig?.organization.id).toBe("org_test_1");
	});
});

// ---------------------------------------------------------------------------
// Mount lifecycle (load config → mount React)
// ---------------------------------------------------------------------------

describe("<flock-donate> — a key or API host changed while the config loads", () => {
	/** A config response the test releases when it chooses. */
	function deferred(): {
		promise: Promise<Response>;
		resolve: (r: Response) => void;
	} {
		let resolve!: (r: Response) => void;
		const promise = new Promise<Response>((r) => {
			resolve = r;
		});
		return { promise, resolve };
	}
	const okConfig = (orgId: string): Response =>
		new Response(
			JSON.stringify(
				makeEmbedConfig({ organization: { id: orgId, name: orgId } }),
			),
			{
				status: 200,
				headers: { "Content-Type": "application/json" },
			},
		);
	const keyOf = (
		call: Parameters<typeof globalThis.fetch>,
	): string | undefined =>
		new Headers((call[1] as RequestInit | undefined)?.headers).get(
			"X-Flock-Pk",
		) ?? undefined;

	// A page (or a framework wrapper) that sets the key again before the first
	// config has come back used to be ignored: the first load mounted the form
	// for the OLD key -- gifts for the wrong organization.
	it("mounts the newer key's form, never the superseded one", async () => {
		const first = deferred();
		fetchSpy.mockReset();
		fetchSpy.mockImplementationOnce(() => first.promise);
		fetchSpy.mockImplementationOnce(() => Promise.resolve(okConfig("org_b")));
		const el = await mount({ "publishable-key": "pk_test_aaa" });
		el.publishableKey = "pk_test_bbb";
		await el.updateComplete;
		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
		expect(
			keyOf(fetchSpy.mock.calls[1] as Parameters<typeof globalThis.fetch>),
		).toBe("pk_test_bbb");
		first.resolve(okConfig("org_a"));
		const opts = await waitForMount();
		await new Promise((r) => setTimeout(r, 0));
		expect(mockedMountDonationFlow).toHaveBeenCalledTimes(1);
		expect(opts.config.organization.id).toBe("org_b");
		expect(opts.backend).toBe(el.backendClient);
	});

	// The smoke page set the API host from script after the element had started
	// loading from the default host; that load's 401 then showed "Donation form
	// unavailable" over the form the right host would have served.
	it("loads from the API host set while the first load runs, and the first load's failure never shows", async () => {
		const first = deferred();
		fetchSpy.mockReset();
		fetchSpy.mockImplementationOnce(() => first.promise);
		fetchSpy.mockImplementationOnce(() =>
			Promise.resolve(okConfig("org_local")),
		);
		const el = await mount({ "publishable-key": "pk_test_aaa" });
		el.apiBaseUrl = "http://127.0.0.1:9999";
		await el.updateComplete;
		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
		expect(String(fetchSpy.mock.calls[1]?.[0])).toContain(
			"http://127.0.0.1:9999/v1/embed/config",
		);
		const opts = await waitForMount();
		first.resolve(
			new Response(JSON.stringify({ code: "invalid_key" }), {
				status: 401,
				headers: { "Content-Type": "application/json" },
			}),
		);
		await new Promise((r) => setTimeout(r, 10));
		expect(opts.config.organization.id).toBe("org_local");
		expect(el.querySelector(".flock-donate-error")).toBeNull();
		expect(el.querySelector(".flock-donate-mount")).not.toBeNull();
	});
});

describe("<flock-donate> — mount lifecycle", () => {
	it("injects the bundled stylesheet exactly once on first mount", async () => {
		await mount({ "publishable-key": "pk_test_abc" });
		await waitForMount();
		expect(mockedEnsureStylesheetInjected).toHaveBeenCalledTimes(1);
	});

	it("renders a loading placeholder while /v1/embed/config is in flight", async () => {
		// Make the fetch never resolve so the loading state sticks for the
		// duration of the test.
		fetchSpy.mockReset();
		fetchSpy.mockReturnValue(new Promise(() => undefined));
		const el = await mount({ "publishable-key": "pk_test_abc" });
		const loading = el.querySelector(".flock-donate-loading");
		expect(loading).not.toBeNull();
		expect(loading?.textContent).toContain("Loading donation form");
		// And the React mount has NOT yet been called.
		expect(mockedMountDonationFlow).not.toHaveBeenCalled();
	});

	it("mounts the React tree into a div in the element's light DOM after config loads", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc" });
		const opts = await waitForMount();
		// The container is a fresh div appended by the shell; the loading
		// placeholder has been replaced.
		expect(el.querySelector(".flock-donate-loading")).toBeNull();
		const container = el.querySelector(".flock-donate-mount");
		expect(container).not.toBeNull();
		expect(opts.container).toBe(container);
	});

	it("forwards the backend client and config to mountDonationFlow", async () => {
		const el = await mount({ "publishable-key": "pk_test_abc" });
		const opts = await waitForMount();
		expect(opts.backend).toBe(el.backendClient);
		expect(opts.config.organization.id).toBe("org_test_1");
	});

	it("forwards success-url as returnUrl", async () => {
		await mount({
			"publishable-key": "pk_test_abc",
			"success-url": "https://example.com/thanks",
		});
		const opts = await waitForMount();
		expect(opts.returnUrl).toBe("https://example.com/thanks");
	});

	it("forwards theme-color as brandColorOverride", async () => {
		await mount({
			"publishable-key": "pk_test_abc",
			"theme-color": "#1e3a8a",
		});
		const opts = await waitForMount();
		expect(opts.brandColorOverride).toBe("#1e3a8a");
	});

	it('forwards funds="" as disableFundPicker=true (explicit hide)', async () => {
		await mount({ "publishable-key": "pk_test_abc", funds: "" });
		const opts = await waitForMount();
		expect(opts.disableFundPicker).toBe(true);
	});

	it("forwards funds=null as disableFundPicker=false (default behavior)", async () => {
		await mount({ "publishable-key": "pk_test_abc" });
		const opts = await waitForMount();
		expect(opts.disableFundPicker).toBe(false);
	});

	it("renders an error placeholder when /v1/embed/config rejects", async () => {
		fetchSpy.mockReset();
		mockFetchError(500, { code: "internal_error" });
		const el = await mount({ "publishable-key": "pk_test_abc" });
		// Wait long enough for the rejected promise to settle and the
		// catch branch to render its placeholder.
		await vi.waitFor(() => {
			expect(el.querySelector(".flock-donate-error")).not.toBeNull();
		});
		expect(el.querySelector(".flock-donate-error")?.textContent).toContain(
			"Donation form unavailable",
		);
		// And the React tree was never mounted.
		expect(mockedMountDonationFlow).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// Disconnect lifecycle
// ---------------------------------------------------------------------------

describe("<flock-donate> — disconnect lifecycle", () => {
	it("unmounts the React tree when the element is removed", async () => {
		const mountedFlow = makeMountedFlow();
		mockedMountDonationFlow.mockReturnValueOnce(mountedFlow);
		const el = await mount({ "publishable-key": "pk_test_abc" });
		await waitForMount();
		el.remove();
		expect(mountedFlow.unmount).toHaveBeenCalledTimes(1);
	});

	it("disconnect is a no-op when the React tree never mounted", async () => {
		// Hold the config fetch open so the mount never happens.
		fetchSpy.mockReset();
		fetchSpy.mockReturnValue(new Promise(() => undefined));
		const el = await mount({ "publishable-key": "pk_test_abc" });
		// Removing without ever mounting must NOT throw.
		expect(() => el.remove()).not.toThrow();
	});
});

// ---------------------------------------------------------------------------
// Attribute updates after mount
// ---------------------------------------------------------------------------

describe("<flock-donate> — attribute updates after mount", () => {
	it("theme change triggers mounted.update with the resolved isDark", async () => {
		const flow = makeMountedFlow();
		mockedMountDonationFlow.mockReturnValueOnce(flow);
		const el = await mount({
			"publishable-key": "pk_test_abc",
			theme: "light",
		});
		await waitForMount();
		el.setAttribute("theme", "dark");
		await el.updateComplete;
		expect(flow.update).toHaveBeenCalledWith(
			expect.objectContaining({ isDark: true }),
		);
	});

	it("theme-color change triggers mounted.update with the new brand color", async () => {
		const flow = makeMountedFlow();
		mockedMountDonationFlow.mockReturnValueOnce(flow);
		const el = await mount({ "publishable-key": "pk_test_abc" });
		await waitForMount();
		el.setAttribute("theme-color", "#0ea5e9");
		await el.updateComplete;
		expect(flow.update).toHaveBeenCalledWith(
			expect.objectContaining({ brandColorOverride: "#0ea5e9" }),
		);
	});

	it("funds change to empty string triggers mounted.update disabling the picker", async () => {
		const flow = makeMountedFlow();
		mockedMountDonationFlow.mockReturnValueOnce(flow);
		const el = await mount({ "publishable-key": "pk_test_abc" });
		await waitForMount();
		el.setAttribute("funds", "");
		await el.updateComplete;
		expect(flow.update).toHaveBeenCalledWith(
			expect.objectContaining({ disableFundPicker: true }),
		);
	});

	it("publishable-key change tears down the mount and re-mounts", async () => {
		const firstFlow = makeMountedFlow();
		const secondFlow = makeMountedFlow();
		mockedMountDonationFlow
			.mockReturnValueOnce(firstFlow)
			.mockReturnValueOnce(secondFlow);
		const el = await mount({ "publishable-key": "pk_test_abc" });
		await waitForMount();
		// Swap to a different valid key. The shell tears down the existing
		// mount and starts a fresh init flow with a new BackendClient.
		el.setAttribute("publishable-key", "pk_test_def");
		await el.updateComplete;
		expect(firstFlow.unmount).toHaveBeenCalledTimes(1);
		await waitForMount(2);
	});
});

// ---------------------------------------------------------------------------
// API base URL prod-safety
// ---------------------------------------------------------------------------

describe("<flock-donate> — apiBaseUrl prod-safety", () => {
	let originalLocation: PropertyDescriptor | undefined;

	function setHostname(host: string): void {
		originalLocation = Object.getOwnPropertyDescriptor(window, "location");
		Object.defineProperty(window, "location", {
			configurable: true,
			value: { ...window.location, hostname: host },
		});
	}

	afterEach(() => {
		if (originalLocation) {
			Object.defineProperty(window, "location", originalLocation);
			originalLocation = undefined;
		}
	});

	it("honors api-base-url override on localhost", async () => {
		setHostname("localhost");
		await mount({
			"publishable-key": "pk_test_abc",
			"api-base-url": "https://api.dev.example.com",
		});
		await waitForMount();
		// First call's URL prefix tells us which baseUrl the BackendClient
		// resolved.
		const url = String(fetchSpy.mock.calls[0]?.[0] ?? "");
		expect(url.startsWith("https://api.dev.example.com")).toBe(true);
	});

	it("honors api-base-url override on a *.dev.* host", async () => {
		setHostname("payments.dev.1stflock.com");
		await mount({
			"publishable-key": "pk_test_abc",
			"api-base-url": "https://api.dev.example.com",
		});
		await waitForMount();
		const url = String(fetchSpy.mock.calls[0]?.[0] ?? "");
		expect(url.startsWith("https://api.dev.example.com")).toBe(true);
	});

	it("ignores api-base-url override on a production host (warns + falls back to prod)", async () => {
		setHostname("customer-church.org");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		try {
			await mount({
				"publishable-key": "pk_test_abc",
				"api-base-url": "https://api.dev.example.com",
			});
			await waitForMount();
			// Override discarded — request went to prod.
			const url = String(fetchSpy.mock.calls[0]?.[0] ?? "");
			expect(url.startsWith("https://api.1stflock.com")).toBe(true);
			// And a developer-visible warning was logged.
			expect(warn).toHaveBeenCalledWith(
				expect.stringMatching(/apiBaseUrl override.*ignored/i),
			);
		} finally {
			warn.mockRestore();
		}
	});

	it("uses the prod base URL by default when api-base-url is unset", async () => {
		setHostname("localhost");
		await mount({ "publishable-key": "pk_test_abc" });
		await waitForMount();
		const url = String(fetchSpy.mock.calls[0]?.[0] ?? "");
		expect(url.startsWith("https://api.1stflock.com")).toBe(true);
	});
});
