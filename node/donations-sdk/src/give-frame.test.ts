/**
 * The give frame: the donations embed as a page of its own, loaded by the
 * live-stream player's Give panel in an iframe and driven by a give session
 * the player's server made for one broadcast.
 *
 * What matters, and is therefore tested:
 *   1. It reads its session, API, parent and theme from the address's
 *      fragment and refuses anything that is not exactly what the player
 *      writes -- an API or a parent that is not ours, a session that is not
 *      one -- without asking any server.
 *   2. Its requests carry the session (never a publishable key).
 *   3. It tells the player only what the player needs -- ready, done,
 *      close, Escape, unavailable -- and only the player's own origin; it
 *      takes a theme change only from that origin.
 *   4. It is white-label: nothing names the platform, and nothing links
 *      anywhere but to the two Google pages reCAPTCHA's notice must link to
 *      (the notice stands in for reCAPTCHA's badge, which covered Pay).
 *   5. Anything going wrong is said calmly, without internal states.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BackendClient } from "./api/backend-client.js";
import {
	GIVE_MESSAGES,
	type GiveFrameMount,
	mountGiveFrame,
	readGiveFrameParams,
} from "./give-frame.js";
import { mountDonationFlow } from "./react-mount.js";

const SESSION =
	"lgs1.eyJjIjoiMSIsInMiOiIyIiwieCI6MywibiI6IjQifQ.c2lnbmF0dXJlc2lnbmF0dXJlc2lnbmF0dXJlMTIzNDU2";
const API = "https://api.dev.1stflock.com";
const PARENT = "https://dev.1stflock.com";
const FRAME = { protocol: "https:", hostname: "sandbox.payments.1stflock.com" };

function hash(fields: Record<string, string>): string {
	return `#${new URLSearchParams(fields).toString()}`;
}

const GOOD = { session: SESSION, api: API, parent: PARENT, theme: "dark" };

describe("reading the fragment", () => {
	it("takes exactly what the player writes", () => {
		expect(readGiveFrameParams(hash(GOOD), FRAME)).toEqual({
			ok: true,
			params: {
				session: SESSION,
				apiBaseUrl: API,
				parentOrigin: PARENT,
				theme: "dark",
			},
		});
	});

	it.each([
		["https://api.1stflock.com"],
		["https://api.dev.1stflock.com"],
		["https://api-demo.1stflock.com"],
		["https://api.1stflock.com/"],
	])("accepts our API at %s", (api) => {
		const r = readGiveFrameParams(hash({ ...GOOD, api }), FRAME);
		expect(r.ok).toBe(true);
		if (r.ok) expect(r.params.apiBaseUrl).toBe(api.replace(/\/$/, ""));
	});

	it.each([
		["https://evil.example"],
		["https://api.1stflock.com.evil.example"],
		["https://evil.example/https://api.1stflock.com"],
		["http://api.1stflock.com"],
		["https://api.1stflock.com/v1"],
		["https://user@api.1stflock.com"],
		["https://api.a.b.1stflock.com"],
		["javascript:alert(1)"],
		["http://127.0.0.1:8000"],
		[""],
	])("refuses an API that is not ours: %s", (api) => {
		expect(readGiveFrameParams(hash({ ...GOOD, api }), FRAME).ok).toBe(false);
	});

	it("takes a loopback API only when the frame itself is on this computer", () => {
		const local = { protocol: "http:", hostname: "127.0.0.1" };
		expect(
			readGiveFrameParams(
				hash({ ...GOOD, api: "http://127.0.0.1:8000" }),
				local,
			).ok,
		).toBe(true);
		expect(
			readGiveFrameParams(
				hash({ ...GOOD, api: "http://127.0.0.1:8000" }),
				FRAME,
			).ok,
		).toBe(false);
	});

	it.each([
		["https://1stflock.com"],
		["https://dev.1stflock.com"],
		["https://www.1stflock.com"],
		["http://127.0.0.1:5173"],
		["http://localhost:3000"],
	])("accepts the player's page at %s", (parent) => {
		expect(readGiveFrameParams(hash({ ...GOOD, parent }), FRAME).ok).toBe(true);
	});

	it.each([
		["https://grace.example.org"],
		["https://1stflock.com.evil.example"],
		["https://evil1stflock.com"],
		["http://1stflock.com"],
		["https://1stflock.com/watch"],
		["*"],
		["null"],
		[""],
	])("refuses a parent that is not the player's page: %s", (parent) => {
		expect(readGiveFrameParams(hash({ ...GOOD, parent }), FRAME).ok).toBe(
			false,
		);
	});

	it.each([
		[""],
		["pk_live_abc"],
		["lgs1.only-two"],
		["lgs1.a.b.c"],
		["lgs1.<script>.x"],
		[`lgs1.${"a".repeat(600)}.b`],
	])("refuses something that is not a session: %s", (session) => {
		expect(readGiveFrameParams(hash({ ...GOOD, session }), FRAME).ok).toBe(
			false,
		);
	});

	it("follows the device when the theme is missing or unknown", () => {
		const r = readGiveFrameParams(hash({ ...GOOD, theme: "neon" }), FRAME);
		expect(r.ok && r.params.theme).toBe("auto");
		const { theme: _t, ...rest } = GOOD;
		const r2 = readGiveFrameParams(hash(rest), FRAME);
		expect(r2.ok && r2.params.theme).toBe("auto");
	});

	it("refuses an empty fragment", () => {
		expect(readGiveFrameParams("", FRAME).ok).toBe(false);
	});
});

// ---------------------------------------------------------------------------

const CONFIG = {
	organization: { id: "org-1", name: "Grace Church", logo_url: null },
	theme: {},
	suggested_amounts_cents: [2500, 5000, 10000],
	frequencies: ["one_time"],
	funds: [{ id: "fund-1", name: "General Fund", is_default: true }],
	rates: {
		card_pct: 0.029,
		card_fixed_cents: 30,
		ach_pct: 0.008,
		ach_fixed_cents: 30,
		ach_cap_cents: 500,
	},
	card_tokenization_public_key: "tok-key",
	tax: { ein: null, deductible: true },
	payment_methods: { card: true, ach: false },
};

function json(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

interface Harness {
	container: HTMLElement;
	posted: Array<{ data: unknown; origin: string }>;
	fetch: ReturnType<typeof vi.fn>;
	mount: GiveFrameMount | null;
	replaced: string[];
}

async function start(
	fields: Record<string, string> = GOOD,
	answer: () => Promise<Response> = async () => json(200, CONFIG),
): Promise<Harness> {
	const container = document.createElement("div");
	document.body.appendChild(container);
	const posted: Harness["posted"] = [];
	const replaced: string[] = [];
	const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) =>
		answer(),
	);
	const mount = await mountGiveFrame({
		container,
		location: {
			hash: hash(fields),
			protocol: FRAME.protocol,
			hostname: FRAME.hostname,
			pathname: "/v1/give",
		},
		parent: {
			postMessage: (data: unknown, origin: string) => {
				posted.push({ data, origin });
			},
		},
		replaceUrl: (url) => replaced.push(url),
		fetch: fetchMock as unknown as typeof globalThis.fetch,
	});
	return { container, posted, fetch: fetchMock, mount, replaced };
}

async function settle(): Promise<void> {
	for (let i = 0; i < 5; i++) {
		await new Promise((r) => setTimeout(r, 0));
	}
}

describe("the frame", () => {
	let h: Harness | null = null;

	beforeEach(() => {
		document.body.innerHTML = "";
	});

	afterEach(() => {
		h?.mount?.unmount();
		h = null;
	});

	it("asks for its church with the session, never a key, and says it is ready", async () => {
		h = await start();
		await settle();
		expect(h.fetch).toHaveBeenCalledTimes(1);
		const [url, init] = h.fetch.mock.calls[0] ?? [];
		expect(String(url)).toBe(`${API}/v1/embed/config`);
		const headers = (init as RequestInit).headers as Record<string, string>;
		expect(headers["X-Flock-Give-Session"]).toBe(SESSION);
		expect(headers["X-Flock-Pk"]).toBeUndefined();
		expect((init as RequestInit).credentials).toBe("omit");
		expect(h.posted).toEqual([
			{ data: { type: GIVE_MESSAGES.ready }, origin: PARENT },
		]);
	});

	it("offers Show my name on screen, unticked, only when the session's config says it is honoured", async () => {
		h = await start(GOOD, async () =>
			json(200, { ...CONFIG, live_stream: { name_on_screen: true } }),
		);
		await settle();
		const box = h.container.querySelector<HTMLInputElement>("#live-show-name");
		expect(box).not.toBeNull();
		expect(box?.checked).toBe(false);
		expect(h.container.textContent).toContain(
			"show their amount briefly over the video and stay in this stream’s chat",
		);
	});

	it("keeps Back / Next in view at the bottom of the panel", async () => {
		h = await start();
		await settle();
		const nav = h.container.querySelector('[data-testid="donation-nav"]');
		expect(nav?.getAttribute("data-pinned")).toBe("true");
	});

	it("offers nothing about the screen when the API does not say it honours the choice", async () => {
		h = await start();
		await settle();
		expect(h.container.querySelector("#live-show-name")).toBeNull();
		expect(
			h.container.querySelector('[data-testid="live-gift-notice"]'),
		).toBeNull();
	});

	it("drops the session from the address once it has it", async () => {
		h = await start();
		expect(h.replaced).toEqual(["/v1/give"]);
	});

	it("shows the church's giving form in the theme it was asked for", async () => {
		h = await start();
		await settle();
		expect(h.container.textContent).toContain("Grace Church");
		const root = h.container.querySelector(".flock-donate-root");
		expect(root?.classList.contains("dark")).toBe(true);
	});

	it("names nobody but the church, and links only to reCAPTCHA's required Google pages", async () => {
		h = await start();
		await settle();
		const text = h.container.textContent ?? "";
		expect(text).not.toMatch(/1st\s*flock|1stflock|powered by|processed by/i);
		const links = [...h.container.querySelectorAll("a[href]")];
		expect(links.map((a) => a.getAttribute("href"))).toEqual([
			"https://policies.google.com/privacy",
			"https://policies.google.com/terms",
		]);
		for (const a of links) {
			expect(a.getAttribute("target")).toBe("_blank");
			expect(a.getAttribute("rel")).toBe("noopener noreferrer");
		}
		expect(h.container.innerHTML).not.toMatch(/1stflock/i);
	});

	it("hides reCAPTCHA's floating badge (it covered Pay) and shows Google's required notice instead", async () => {
		h = await start();
		await settle();
		// The bundled stylesheet hides .grecaptcha-badge under this class only.
		expect(
			document.documentElement.classList.contains("flock-give-frame"),
		).toBe(true);
		const notice = h.container.querySelector("[data-recaptcha-notice]");
		expect(notice?.textContent).toBe(
			"This site is protected by reCAPTCHA and the Google Privacy Policy and Terms of Service apply.",
		);
	});

	it("shows no reCAPTCHA notice to a church that takes no cards (reCAPTCHA never loads)", async () => {
		h = await start(GOOD, async () =>
			json(200, { ...CONFIG, payment_methods: { card: false, ach: true } }),
		);
		await settle();
		expect(h.container.textContent).toContain("Grace Church");
		expect(h.container.querySelector("[data-recaptcha-notice]")).toBeNull();
	});

	it("does not keep its own branded default color", async () => {
		h = await start();
		await settle();
		const root = h.container.querySelector<HTMLElement>(".flock-donate-root");
		expect(root?.style.getPropertyValue("--color-primary")).not.toBe("#16a34a");
	});

	it("passes Escape to the player", async () => {
		h = await start();
		await settle();
		window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		expect(h.posted.at(-1)).toEqual({
			data: { type: GIVE_MESSAGES.escape },
			origin: PARENT,
		});
	});

	it("does not pass on an Escape something inside already handled", async () => {
		h = await start();
		await settle();
		const before = h.posted.length;
		const e = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
		e.preventDefault();
		window.dispatchEvent(e);
		expect(h.posted.length).toBe(before);
	});

	it("takes a theme change from the player's page only", async () => {
		h = await start();
		await settle();
		const root = () => h?.container.querySelector(".flock-donate-root");
		window.dispatchEvent(
			new MessageEvent("message", {
				origin: "https://evil.example",
				data: { type: GIVE_MESSAGES.theme, theme: "light" },
			}),
		);
		await settle();
		expect(root()?.classList.contains("dark")).toBe(true);
		window.dispatchEvent(
			new MessageEvent("message", {
				origin: PARENT,
				data: { type: GIVE_MESSAGES.theme, theme: "light" },
			}),
		);
		await settle();
		expect(root()?.classList.contains("dark")).toBe(false);
	});

	it("refuses a bad fragment calmly, asks nobody, and tells no one but a valid parent", async () => {
		h = await start({ ...GOOD, api: "https://evil.example" });
		await settle();
		expect(h.fetch).not.toHaveBeenCalled();
		expect(h.container.textContent).toContain(
			"Giving isn't available right now.",
		);
		expect(h.posted).toEqual([
			{
				data: { type: GIVE_MESSAGES.unavailable, reason: "unavailable" },
				origin: PARENT,
			},
		]);
		h.mount = null;
	});

	it("tells nobody when the parent itself is not the player's page", async () => {
		h = await start({ ...GOOD, parent: "https://evil.example" });
		await settle();
		expect(h.posted).toEqual([]);
		h.mount = null;
	});

	it.each([
		[503, "unavailable"],
		[403, "unavailable"],
		[401, "unavailable"],
		[500, "unavailable"],
		[410, "expired"],
	])(
		"says giving is unavailable when the server answers %i",
		async (status, reason) => {
			h = await start(GOOD, async () =>
				json(status, { detail: "donations unavailable" }),
			);
			await settle();
			const text = h.container.textContent ?? "";
			expect(text).toContain(
				reason === "expired"
					? "This giving session has ended."
					: "Giving isn't available right now.",
			);
			// No status codes, no server words.
			expect(text).not.toMatch(
				/\d{3}|donations unavailable|session expired|error/i,
			);
			expect(h.posted).toEqual([
				{ data: { type: GIVE_MESSAGES.unavailable, reason }, origin: PARENT },
			]);
			h.mount = null;
		},
	);

	it("says giving is unavailable when the server cannot be reached", async () => {
		h = await start(GOOD, async () => {
			throw new TypeError("Failed to fetch");
		});
		await settle();
		expect(h.container.textContent).toContain(
			"Giving isn't available right now.",
		);
		h.mount = null;
	});
});

describe("under the give frame's Content-Security-Policy", () => {
	beforeEach(() => {
		document.head.querySelector("#flock-donate-bundled-css")?.remove();
		Reflect.deleteProperty(globalThis, "__webpack_nonce__");
		vi.resetModules();
	});

	async function freshStart(nonce?: string): Promise<GiveFrameMount | null> {
		const { mountGiveFrame: mount } = await import("./give-frame.js");
		const container = document.createElement("div");
		document.body.appendChild(container);
		return mount({
			container,
			location: {
				hash: hash(GOOD),
				protocol: FRAME.protocol,
				hostname: FRAME.hostname,
				pathname: "/v1/give",
			},
			parent: { postMessage: () => {} },
			replaceUrl: () => {},
			fetch: (async () =>
				json(200, CONFIG)) as unknown as typeof globalThis.fetch,
			...(nonce ? { nonce } : {}),
		});
	}

	it("gives its stylesheet the page's nonce, so no 'unsafe-inline' is needed", async () => {
		const m = await freshStart("bm9uY2Utb2YtdGhpcy1wYWdl");
		await settle();
		const style = document.head.querySelector("#flock-donate-bundled-css");
		expect(style?.getAttribute("nonce")).toBe("bm9uY2Utb2YtdGhpcy1wYWdl");
		m?.unmount();
	});

	it("hands the nonce to the scroll lock behind the form's dropdowns", async () => {
		const m = await freshStart("bm9uY2Utb2YtdGhpcy1wYWdl");
		await settle();
		expect(
			(globalThis as { __webpack_nonce__?: string }).__webpack_nonce__,
		).toBe("bm9uY2Utb2YtdGhpcy1wYWdl");
		m?.unmount();
	});

	it("adds no nonce anywhere when the page has none", async () => {
		const m = await freshStart();
		await settle();
		expect(
			document.head
				.querySelector("#flock-donate-bundled-css")
				?.hasAttribute("nonce"),
		).toBe(false);
		expect(
			(globalThis as { __webpack_nonce__?: string }).__webpack_nonce__,
		).toBeUndefined();
		m?.unmount();
	});

	/** Plaid Link's loader, as it writes its stylesheet when Link opens: built in script, appended to <head>. */
	function plaidStyle(id = "plaid-link-stylesheet"): HTMLStyleElement {
		const style = document.createElement("style");
		style.id = id;
		style.textContent = "#plaid-link-temporary-id{overflow:hidden}";
		return style;
	}
	/** A nonce as a browser reports it ("" when none; happy-dom leaves it undefined). */
	const nonceOf = (el: HTMLElement): string => el.nonce ?? "";

	it("gives Plaid Link's own stylesheet the page's nonce as Plaid appends it to <head>", async () => {
		const m = await freshStart("bm9uY2Utb2YtdGhpcy1wYWdl");
		await settle();
		const style = plaidStyle();
		expect(document.head.appendChild(style)).toBe(style);
		expect(nonceOf(style)).toBe("bm9uY2Utb2YtdGhpcy1wYWdl");
		// The attribute (which selectors could read) is not written.
		expect(style.hasAttribute("nonce")).toBe(false);
		m?.unmount();
	});

	it("gives nothing else in <head> the nonce: other styles, other ids, scripts", async () => {
		const m = await freshStart("bm9uY2Utb2YtdGhpcy1wYWdl");
		await settle();
		const other = plaidStyle("evil-stylesheet");
		const lookalike = plaidStyle("plaid-link-stylesheet-2");
		const script = document.createElement("script");
		script.id = "plaid-link-stylesheet";
		for (const el of [other, lookalike, script]) document.head.appendChild(el);
		const inBody = document.body.appendChild(plaidStyle());
		expect([other, lookalike, script, inBody].map(nonceOf)).toEqual([
			"",
			"",
			"",
			"",
		]);
		m?.unmount();
	});

	it("keeps a nonce Plaid already gave its stylesheet", async () => {
		const m = await freshStart("bm9uY2Utb2YtdGhpcy1wYWdl");
		await settle();
		const style = plaidStyle();
		style.nonce = "cGxhaWRzLW93bi1ub25jZS12YWx1ZQ==";
		document.head.appendChild(style);
		expect(nonceOf(style)).toBe("cGxhaWRzLW93bi1ub25jZS12YWx1ZQ==");
		m?.unmount();
	});

	it("gives Plaid's stylesheet probe the nonce as Plaid appends it to <body>, and nothing else there", async () => {
		const m = await freshStart("bm9uY2Utb2YtdGhpcy1wYWdl");
		await settle();
		const probe = document.createElement("style");
		probe.textContent =
			"#link-stylesheet-test-42 { width: 100px; height: 100px; }";
		expect(document.body.appendChild(probe)).toBe(probe);
		expect(nonceOf(probe)).toBe("bm9uY2Utb2YtdGhpcy1wYWdl");
		const others = [
			"#link-stylesheet-test-42 { width: 100px; height: 100px; } body{display:none}",
			"#link-stylesheet-test-420 { width: 100px; height: 100px; }",
			"body{background:url(https://evil.example/x)}",
		].map((text) => {
			const style = document.createElement("style");
			style.textContent = text;
			return document.body.appendChild(style);
		});
		expect(others.map(nonceOf)).toEqual(["", "", ""]);
		// Plaid's id on a <style> in <body> is not Plaid's stylesheet either.
		expect(nonceOf(document.body.appendChild(plaidStyle()))).toBe("");
		// Everything else React or anyone appends to <body> passes through as it was.
		const div = document.createElement("div");
		expect(document.body.appendChild(div)).toBe(div);
		m?.unmount();
	});

	it("puts <head> back when the frame is taken down", async () => {
		const m = await freshStart("bm9uY2Utb2YtdGhpcy1wYWdl");
		await settle();
		expect(Object.hasOwn(document.head, "appendChild")).toBe(true);
		expect(Object.hasOwn(document.body, "appendChild")).toBe(true);
		m?.unmount();
		expect(Object.hasOwn(document.head, "appendChild")).toBe(false);
		expect(Object.hasOwn(document.body, "appendChild")).toBe(false);
		const style = document.head.appendChild(plaidStyle());
		expect(nonceOf(style)).toBe("");
	});

	it("leaves <head> alone when the page has no nonce", async () => {
		const m = await freshStart();
		await settle();
		expect(Object.hasOwn(document.head, "appendChild")).toBe(false);
		expect(nonceOf(document.head.appendChild(plaidStyle()))).toBe("");
		m?.unmount();
	});

	it("puts <head> back when the frame cannot start (the session has ended)", async () => {
		const { mountGiveFrame: mount } = await import("./give-frame.js");
		const container = document.createElement("div");
		document.body.appendChild(container);
		await mount({
			container,
			location: {
				hash: hash(GOOD),
				protocol: FRAME.protocol,
				hostname: FRAME.hostname,
				pathname: "/v1/give",
			},
			parent: { postMessage: () => {} },
			replaceUrl: () => {},
			fetch: (async () =>
				json(410, { detail: "gone" })) as unknown as typeof globalThis.fetch,
			nonce: "bm9uY2Utb2YtdGhpcy1wYWdl",
		});
		await settle();
		expect(Object.hasOwn(document.head, "appendChild")).toBe(false);
		expect(Object.hasOwn(document.body, "appendChild")).toBe(false);
	});

	it("reads the nonce from its own script tag when it boots", async () => {
		const { bootGiveFrameIfAsked } = await import("./give-frame.js");
		const script = document.createElement("script");
		script.setAttribute("data-flock-give-frame", "");
		script.nonce = "Ym9vdC1ub25jZS1mb3ItdGhlLWZyYW1l";
		Object.defineProperty(document, "currentScript", {
			configurable: true,
			get: () => script,
		});
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async () => json(200, CONFIG));
		// In this test window.parent is the window itself: swallow the frame's signals to it.
		const postSpy = vi
			.spyOn(window, "postMessage")
			.mockImplementation(() => {});
		try {
			window.history.replaceState(null, "", `/v1/give${hash(GOOD)}`);
			bootGiveFrameIfAsked();
			await settle();
			expect(
				document.head
					.querySelector("#flock-donate-bundled-css")
					?.getAttribute("nonce"),
			).toBe("Ym9vdC1ub25jZS1mb3ItdGhlLWZyYW1l");
		} finally {
			fetchSpy.mockRestore();
			postSpy.mockRestore();
			Reflect.deleteProperty(document, "currentScript");
		}
	});
});

describe("the reCAPTCHA notice outside the give frame", () => {
	it("is not shown by <flock-donate> on a church's own page, where reCAPTCHA's badge stays", async () => {
		const container = document.createElement("div");
		document.body.appendChild(container);
		const backend = new BackendClient({
			giveSession: SESSION,
			baseUrl: API,
			fetch: (async () =>
				json(200, CONFIG)) as unknown as typeof globalThis.fetch,
		});
		const flow = mountDonationFlow({
			container,
			backend,
			config: CONFIG as unknown as Parameters<
				typeof mountDonationFlow
			>[0]["config"],
			isDark: false,
		});
		await settle();
		expect(container.textContent).toContain("Grace Church");
		expect(container.querySelector("[data-recaptcha-notice]")).toBeNull();
		flow.unmount();
	});
});
