/**
 * The give frame: the donations embed as a page of its own, for the Give
 * panel inside a live-stream player.
 *
 * The player (a church's watch page, or its embed on the church's own
 * website) loads `https://<payments host>/v1/give#session=…&api=…&parent=…&theme=…`
 * in an iframe inside its stage. This page boots from the same bundle as
 * `<flock-donate>` (`<script src="/vX.Y.Z/donations-embed.js" data-flock-give-frame>`)
 * and mounts the same DonationFlow -- so card fields stay in the processor's
 * own frames inside THIS document, on this origin, never in the player's page,
 * and the player itself only ever talks to its own API.
 *
 * Instead of a publishable key the frame carries a give session the player's
 * server made for one broadcast (`X-Flock-Give-Session`); the church, and so
 * the merchant charged, come from that session on the server alone.
 *
 * The fragment, not the query: a fragment is never sent to a server or in a
 * Referer, and the frame drops it from its address as soon as it has read it.
 *
 * What the frame tells the player (`postMessage`, to the player's origin and
 * no other):
 *   { type: "flock-give:ready" }                 the form is showing
 *   { type: "flock-give:done" }                  a gift went through (nothing about it or the donor)
 *   { type: "flock-give:close" }                 the donor cancelled, or closed the thank-you
 *   { type: "flock-give:escape" }                Escape pressed inside the frame
 *   { type: "flock-give:unavailable", reason }   "unavailable" | "expired": the frame says so itself
 * What it takes from the player (only from that origin):
 *   { type: "flock-give:theme", theme: "light" | "dark" }
 *
 * White-label: the church's name and colour, nothing of the platform's, and no
 * links.
 */

import { ApiError, BackendClient } from "./api/backend-client.js";
import {
	type MountedFlow,
	type ThemeMode,
	mountDonationFlow,
	resolveDarkMode,
} from "./react-mount.js";
import { ensureStylesheetInjected } from "./styles-injector.js";

export const GIVE_MESSAGES = {
	ready: "flock-give:ready",
	done: "flock-give:done",
	close: "flock-give:close",
	escape: "flock-give:escape",
	unavailable: "flock-give:unavailable",
	theme: "flock-give:theme",
} as const;

export interface GiveFrameParams {
	session: string;
	apiBaseUrl: string;
	parentOrigin: string;
	theme: ThemeMode;
}

export type GiveFrameParamsResult =
	| { ok: true; params: GiveFrameParams }
	| { ok: false; reason: string; parentOrigin: string | null };

/** What a give session looks like: `lgs1.<payload>.<signature>`, base64url, bounded. */
const SESSION_RE = /^lgs1\.[A-Za-z0-9_-]{1,400}\.[A-Za-z0-9_-]{1,100}$/;
/** Our API: api.1stflock.com, api.<one label>.1stflock.com or api-<label>.1stflock.com. */
const API_HOST_RE = /^api([.-][a-z0-9-]+)?\.1stflock\.com$/;
/** The player's page: 1stflock.com or any subdomain of it. */
const PARENT_HOST_RE = /^([a-z0-9-]+\.)*1stflock\.com$/;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function isLoopback(hostname: string): boolean {
	return LOOPBACK_HOSTS.has(hostname);
}

/** An origin exactly (scheme, host, optional port; nothing else), or null. */
function exactOrigin(raw: string): URL | null {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return null;
	}
	if (url.username || url.password || url.search || url.hash) return null;
	if (url.pathname !== "/" && url.pathname !== "") return null;
	// `new URL` normalizes; the value must already have been in that form
	// (bar a trailing slash), so nothing odd slipped through.
	if (raw.replace(/\/$/, "") !== url.origin) return null;
	return url;
}

function apiAllowed(
	raw: string,
	frame: { protocol: string; hostname: string },
): string | null {
	const url = exactOrigin(raw);
	if (url === null) return null;
	if (url.protocol === "https:" && API_HOST_RE.test(url.hostname)) {
		return url.origin;
	}
	// An API on this computer only for a frame on this computer (local development).
	if (
		url.protocol === "http:" &&
		isLoopback(url.hostname) &&
		isLoopback(frame.hostname)
	) {
		return url.origin;
	}
	return null;
}

function parentAllowed(raw: string): string | null {
	const url = exactOrigin(raw);
	if (url === null) return null;
	if (url.protocol === "https:" && PARENT_HOST_RE.test(url.hostname)) {
		return url.origin;
	}
	// A player page on this computer (local development). Only signals go to
	// it -- ready, done, close -- never anything about a gift or a donor.
	if (
		(url.protocol === "http:" || url.protocol === "https:") &&
		isLoopback(url.hostname)
	) {
		return url.origin;
	}
	return null;
}

/** Read and check the fragment the player wrote. Asks no server. */
export function readGiveFrameParams(
	hash: string,
	frame: { protocol: string; hostname: string },
): GiveFrameParamsResult {
	const fields = new URLSearchParams(hash.replace(/^#/, ""));
	const parentOrigin = parentAllowed(fields.get("parent") ?? "");
	const fail = (reason: string): GiveFrameParamsResult => ({
		ok: false,
		reason,
		parentOrigin,
	});
	if (parentOrigin === null) return fail("parent");
	const session = fields.get("session") ?? "";
	if (!SESSION_RE.test(session)) return fail("session");
	const apiBaseUrl = apiAllowed(fields.get("api") ?? "", frame);
	if (apiBaseUrl === null) return fail("api");
	const rawTheme = fields.get("theme");
	const theme: ThemeMode =
		rawTheme === "light" || rawTheme === "dark" ? rawTheme : "auto";
	return { ok: true, params: { session, apiBaseUrl, parentOrigin, theme } };
}

export interface GiveFrameMount {
	unmount: () => void;
}

export interface GiveFrameOptions {
	container?: HTMLElement;
	location?: Pick<Location, "hash" | "protocol" | "hostname" | "pathname">;
	parent?: { postMessage: (message: unknown, targetOrigin: string) => void };
	/** How the address loses its fragment; default history.replaceState. */
	replaceUrl?: (url: string) => void;
	/**
	 * The page's Content-Security-Policy nonce (from the page's own
	 * `<script nonce>`), for the <style> elements the form adds at runtime.
	 */
	nonce?: string;
	fetch?: typeof globalThis.fetch;
}

/** The <style> Plaid Link's loader writes into <head> when Link opens. */
export const PLAID_LINK_STYLE_ID = "plaid-link-stylesheet";
/**
 * The <style> Plaid Link's loader appends to <body> first, to test whether
 * this page allows a script-made stylesheet at all (`isInlineStylesheetSupported`):
 * `#link-stylesheet-test-<0..99> { width: 100px; height: 100px; }`.
 */
const PLAID_PROBE_STYLE =
	/^#link-stylesheet-test-\d{1,2} \{ width: 100px; height: 100px; \}$/;

/**
 * Let Plaid Link's two stylesheets in under this page's policy, without
 * loosening it.
 *
 * Plaid's loader (link-initialize.js, allowed by script-src at its exact
 * address) writes two <style> elements from script, observed in the release
 * served 2026-10-03:
 *   - when Link is created, a probe appended to <body> and removed at once,
 *     to see whether this page lets a script-made stylesheet apply. Refused,
 *     it raised a style-src-elem violation on every open, and Link fell back
 *     to drawing itself with style attributes alone;
 *   - when Link opens (on the probe's success), <style id="plaid-link-stylesheet">
 *     appended to <head>: the rules that make Link's frame cover this page and
 *     hold the page still behind it.
 * Plaid gives them the nonce of `document.currentScript` read when that code
 * is first evaluated, which is when Link is created, after the loader's own
 * script has finished: there is no current script then, so no nonce even when
 * the loader's <script> has one.
 *
 * So the frame gives those two elements, and only them, the page's nonce as
 * Plaid appends them: `appendChild` on this page's <head> (that id) and
 * <body> (that exact probe text), for a <style> with no nonce of its own.
 * Every other node passes through untouched. Only script calls appendChild,
 * so nothing written as HTML can use this, and script is already limited by
 * script-src. Returns the function that puts <head> and <body> back.
 */
export function nonceForPlaidLink(doc: Document, nonce: string): () => void {
	const restore: Array<() => void> = [];
	const shim = (
		parent: HTMLElement | null,
		isPlaids: (style: HTMLStyleElement) => boolean,
	): void => {
		if (!parent) return;
		const own = Object.getOwnPropertyDescriptor(parent, "appendChild");
		const original = parent.appendChild;
		parent.appendChild = function appendChild<T extends Node>(
			this: HTMLElement,
			node: T,
		): T {
			if (node instanceof HTMLStyleElement && !node.nonce && isPlaids(node)) {
				node.nonce = nonce;
			}
			return original.call(this, node) as T;
		};
		restore.push(() => {
			if (own) Object.defineProperty(parent, "appendChild", own);
			else Reflect.deleteProperty(parent, "appendChild");
		});
	};
	shim(doc.head, (style) => style.id === PLAID_LINK_STYLE_ID);
	shim(doc.body, (style) => PLAID_PROBE_STYLE.test(style.textContent ?? ""));
	return () => {
		for (const put of restore) put();
	};
}

/** The page behind the form, in the form's own light and dark backgrounds. */
function paint(container: HTMLElement, dark: boolean): void {
	const doc = container.ownerDocument;
	doc.documentElement.style.colorScheme = dark ? "dark" : "light";
	doc.body.style.background = dark ? "#0a0a0a" : "#ffffff";
	doc.body.style.color = dark ? "#fafafa" : "#0a0a0a";
}

const UNAVAILABLE = "Giving isn't available right now.";
const ENDED = "This giving session has ended. Close this and press Give again.";

function say(container: HTMLElement, heading: string): void {
	container.replaceChildren();
	const box = document.createElement("div");
	box.className = "flock-give-message";
	box.setAttribute("role", "status");
	box.style.cssText =
		"padding:24px 16px;text-align:center;font:15px/1.5 system-ui,-apple-system,sans-serif;color:inherit;";
	box.textContent = heading;
	container.appendChild(box);
}

/**
 * Boot the give frame into `container` (default: document.body). Resolves
 * once the frame shows the form or has said why it cannot; null when it
 * could not start at all.
 */
export async function mountGiveFrame(
	opts: GiveFrameOptions = {},
): Promise<GiveFrameMount | null> {
	const container = opts.container ?? document.body;
	const loc = opts.location ?? window.location;
	const parent = opts.parent ?? window.parent;
	const read = readGiveFrameParams(loc.hash, loc);
	// The session never stays in the address, whatever the fragment held.
	(opts.replaceUrl ?? ((url) => history.replaceState(null, "", url)))(
		loc.pathname,
	);
	const post = (message: object, origin: string | null): void => {
		if (origin !== null) parent.postMessage(message, origin);
	};
	if (!read.ok) {
		say(container, UNAVAILABLE);
		post(
			{ type: GIVE_MESSAGES.unavailable, reason: "unavailable" },
			read.parentOrigin,
		);
		return null;
	}
	const { session, apiBaseUrl, parentOrigin, theme } = read.params;
	paint(container, resolveDarkMode(theme));
	if (opts.nonce) {
		// The scroll lock behind the form's dropdowns (react-remove-scroll, via
		// react-style-singleton's get-nonce) writes a <style> whose text it
		// builds at runtime, so it cannot be allowed by hash: it reads the nonce
		// from this global, bundlers' convention for exactly this.
		(globalThis as { __webpack_nonce__?: string }).__webpack_nonce__ =
			opts.nonce;
	}
	const stopNoncing = opts.nonce
		? nonceForPlaidLink(container.ownerDocument, opts.nonce)
		: () => {};
	// reCAPTCHA's floating badge sat over the Pay button's right end in a
	// narrow panel. The stylesheet hides it under this class only (as Google
	// documents, with visibility), and the form shows Google's notice instead.
	container.ownerDocument.documentElement.classList.add("flock-give-frame");
	ensureStylesheetInjected(opts.nonce);
	say(container, "Getting things ready…");

	const backendOptions: ConstructorParameters<typeof BackendClient>[0] = {
		giveSession: session,
		baseUrl: apiBaseUrl,
	};
	if (opts.fetch) backendOptions.fetch = opts.fetch;
	const backend = new BackendClient(backendOptions);
	let config: Awaited<ReturnType<BackendClient["getConfig"]>>;
	try {
		config = await backend.getConfig();
	} catch (err) {
		const ended = err instanceof ApiError && err.status === 410;
		stopNoncing();
		say(container, ended ? ENDED : UNAVAILABLE);
		post(
			{
				type: GIVE_MESSAGES.unavailable,
				reason: ended ? "expired" : "unavailable",
			},
			parentOrigin,
		);
		return null;
	}

	container.replaceChildren();
	const mountPoint = document.createElement("div");
	mountPoint.className = "flock-donate-mount";
	container.appendChild(mountPoint);
	let mounted: MountedFlow | null = mountDonationFlow({
		container: mountPoint,
		backend,
		config,
		isDark: resolveDarkMode(theme),
		variant: "panel",
		onDone: () => post({ type: GIVE_MESSAGES.done }, parentOrigin),
		onClose: () => post({ type: GIVE_MESSAGES.close }, parentOrigin),
	});

	const onKey = (e: KeyboardEvent): void => {
		// Escape that a menu or dialog inside already used stays inside.
		if (e.key === "Escape" && !e.defaultPrevented) {
			post({ type: GIVE_MESSAGES.escape }, parentOrigin);
		}
	};
	const onMessage = (e: MessageEvent): void => {
		if (e.origin !== parentOrigin) return;
		const data = e.data as { type?: unknown; theme?: unknown } | null;
		if (data?.type !== GIVE_MESSAGES.theme) return;
		if (data.theme === "light" || data.theme === "dark") {
			paint(container, data.theme === "dark");
			mounted?.update({ isDark: data.theme === "dark" });
		}
	};
	window.addEventListener("keydown", onKey);
	window.addEventListener("message", onMessage);
	post({ type: GIVE_MESSAGES.ready }, parentOrigin);

	return {
		unmount: () => {
			window.removeEventListener("keydown", onKey);
			window.removeEventListener("message", onMessage);
			stopNoncing();
			mounted?.unmount();
			mounted = null;
		},
	};
}

/**
 * Boot when this bundle was loaded by the give frame's own page
 * (`<script … data-flock-give-frame>`). Anywhere else -- a church's page
 * loading the embed, a bundler import -- it does nothing.
 */
export function bootGiveFrameIfAsked(): void {
	if (typeof document === "undefined") return;
	const script = document.currentScript;
	if (!(script instanceof HTMLScriptElement)) return;
	if (!script.hasAttribute("data-flock-give-frame")) return;
	// Read now: currentScript is null once this script has finished running.
	// (`.nonce`, not the attribute: browsers hide the attribute's value.)
	const nonce = script.nonce || undefined;
	const start = (): void => {
		void mountGiveFrame(nonce ? { nonce } : {});
	};
	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", start, { once: true });
	} else {
		start();
	}
}
