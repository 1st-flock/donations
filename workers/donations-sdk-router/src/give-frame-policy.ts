/**
 * The give frame's Content-Security-Policy, and the inventory of every script
 * and frame the policy lets onto the page.
 *
 * The give frame (`/vX.Y.Z/give`, `/vMAJOR/give`) takes card details: it is a
 * payment page. PCI DSS v4.0 requirement 6.4.3 asks that every script on a
 * payment page be authorised, its integrity assured, and listed with a written
 * justification; 11.6.1 asks for a mechanism that detects unauthorised changes
 * to the page's security-impacting headers and scripts. The policy below is
 * the enforcement half of 6.4.3: a browser loads nothing the inventory does not
 * name. The inventory itself, with the justification for each entry, is
 * GIVE_FRAME_INVENTORY below and GIVE-FRAME-SCRIPTS.md beside this file.
 *
 * Where each source comes from (checked 2026-10-03, Stax.js v1.65.0 as served
 * from staxjs.staxpayments.com, Last-Modified 2026-10-01):
 *
 *   - The processor's own documentation names only the library's address
 *     (https://docs.staxpayments.com/docs/overview-of-staxjs) and says it
 *     embeds Google reCAPTCHA; it publishes no CSP. The rest was read from the
 *     library's source and observed in a headless Chromium run of this frame
 *     against the processor's sandbox (card typed, tokenised and charged):
 *       fattqueryprod.fattlabs.com  merchant + card-vendor config (connect)
 *       apiprod.fattlabs.com        tokenisation (connect)
 *       test.blockchyp.com          the card-number and CVV fields, sandbox merchants (frame)
 *       api.blockchyp.com           the same fields for live merchants (frame) -- the
 *                                   library picks test.* only when the merchant's vendor
 *                                   config says sandbox
 *   - reCAPTCHA, which the library loads into this document: Google's CSP
 *     guidance (https://developers.google.com/recaptcha/docs/faq) --
 *     script-src https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/,
 *     frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/,
 *     connect-src https://www.google.com/recaptcha/.
 *   - Bank linking (the "Bank account" tab): Plaid's CSP guidance
 *     (https://plaid.com/docs/link/web/) -- script-src
 *     https://cdn.plaid.com/link/v2/stable/link-initialize.js, frame-src
 *     https://cdn.plaid.com/, connect-src https://production.plaid.com/ (sandbox:
 *     https://sandbox.plaid.com), style-src-attr 'unsafe-inline'.
 *
 * Deliberately NOT allowed, though the processor's library can ask for them:
 *   - https://secure.networkmerchants.com/token/Collect.js (digital wallets): the
 *     give frame offers card and bank only. Blocked, the library emits an error
 *     event and the card form is unaffected.
 *   - https://www.paypal.com/sdk/js and transactions.fattlabs.com (PayPal): not offered.
 *   - https://staxjs.staxpayments.com/recaptcha-frame.html: used only when the
 *     caller asks for iframe reCAPTCHA (`_iframe_recaptcha`); ours does not.
 *   - api.dev.blockchyp.com / test.dev.blockchyp.com: the card vendor's own
 *     development hosts, never a merchant of ours.
 *
 * Inline styles: never 'unsafe-inline' for <style> elements. The page's own
 * <style> and the embed's stylesheet carry this response's nonce (the bundle
 * reads it from its own <script nonce> and also hands it to the one library
 * that injects a scroll-lock <style> at runtime); the constant <style> elements
 * React renders from the bundle are allowed by hash, computed from the
 * published bundle at release time (`inline_style_hashes` in the version's SRI
 * manifest). Style ATTRIBUTES are allowed ('unsafe-inline' in style-src-attr):
 * the processor's library and Plaid set style attributes on the frames they
 * create, Plaid's guidance requires it even with nonces, and a style attribute
 * cannot run script.
 *
 * Scripts: never 'unsafe-inline' or 'unsafe-eval', and no 'strict-dynamic' --
 * a script the processor's library injects is allowed only if its address is
 * in the inventory. Our own bundle runs by nonce, with its SRI hash.
 *
 * frame-ancestors: CSP checks EVERY ancestor of the frame, not only its parent
 * (CSP3, "Does navigation response match ancestors?"; reproduced in Chromium:
 * a frame allowing only the watch host is refused when the watch page is itself
 * embedded in a church's website). The embedded player is framed by churches'
 * own websites, which nobody can list, so the policy can name only a scheme:
 * https: -- a page served over plain http, whose content anyone on the path can
 * rewrite, never hosts the card form. The sandbox host also admits loopback
 * pages, so a developer's local site can use the sandbox frame.
 */

export type GiveFrameEnvironment = "live" | "sandbox" | "local";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Which policy a host serves; null where the give frame is not served at all. */
export function giveFrameEnvironment(hostname: string): GiveFrameEnvironment | null {
	if (hostname === "payments.1stflock.com") return "live";
	if (hostname === "sandbox.payments.1stflock.com") return "sandbox";
	// Running the server on this computer: local development only. In the
	// cluster the load balancer admits only the three public hostnames, so a
	// deployed router never sees a loopback Host.
	if (LOOPBACK.has(hostname)) return "local";
	return null;
}

export interface InventoryEntry {
	/** Exactly what goes in the directive. */
	source: string;
	directives: ReadonlyArray<"script-src" | "frame-src" | "connect-src">;
	environments: ReadonlyArray<GiveFrameEnvironment>;
	owner: string;
	why: string;
	integrity: string;
}

const ALL: ReadonlyArray<GiveFrameEnvironment> = ["live", "sandbox", "local"];
const TEST: ReadonlyArray<GiveFrameEnvironment> = ["sandbox", "local"];

/** Every third-party source the give frame may use, and why. Order is the policy's order. */
export const GIVE_FRAME_INVENTORY: ReadonlyArray<InventoryEntry> = [
	{
		source: "https://staxjs.staxpayments.com",
		directives: ["script-src"],
		environments: ALL,
		owner: "Card processor",
		why: "Stax.js (staxjs-captcha.js): creates the card-number and CVV fields in the card vendor's frames and tokenises the card; card data never touches this page.",
		integrity:
			"No SRI: the processor serves one unversioned, mutable address and publishes no hashes (a pinned hash would stop every gift on its next release). Origin pinned here; served over HTTPS.",
	},
	{
		source: "https://www.google.com/recaptcha/",
		directives: ["script-src", "frame-src", "connect-src"],
		environments: ALL,
		owner: "Google reCAPTCHA (loaded by the processor's library)",
		why: "Bot and card-testing defence the processor's library runs before it tokenises (api.js, the invisible anchor frame, its verification calls).",
		integrity: "No SRI: Google's loader is unversioned. Path-pinned to /recaptcha/.",
	},
	{
		source: "https://www.gstatic.com/recaptcha/",
		directives: ["script-src"],
		environments: ALL,
		owner: "Google reCAPTCHA",
		why: "The versioned reCAPTCHA runtime api.js loads (releases/<build>/recaptcha__en.js).",
		integrity: "Versioned by Google per release; path-pinned to /recaptcha/.",
	},
	{
		source: "https://recaptcha.google.com/recaptcha/",
		directives: ["frame-src"],
		environments: ALL,
		owner: "Google reCAPTCHA",
		why: "Google's documented alternate host for the reCAPTCHA frame.",
		integrity: "Frame only (no script in this page); path-pinned to /recaptcha/.",
	},
	{
		source: "https://fattqueryprod.fattlabs.com",
		directives: ["connect-src"],
		environments: ALL,
		owner: "Card processor",
		why: "Stax.js reads the merchant's public settings and its card-vendor key (/store/<web payments token>[/vendor]).",
		integrity: "Data only (no code). Same host for sandbox and live merchants.",
	},
	{
		source: "https://apiprod.fattlabs.com",
		directives: ["connect-src"],
		environments: ALL,
		owner: "Card processor",
		why: "Stax.js exchanges the card vendor's token for the processor's payment method (/webpayment/<token>/token).",
		integrity: "Data only (no code). Same host for sandbox and live merchants (sandbox is a property of the merchant's key).",
	},
	{
		source: "https://api.blockchyp.com",
		directives: ["frame-src"],
		environments: ["live"],
		owner: "Card vendor behind the processor",
		why: "The card-number and CVV inputs for live merchants (/secure-input), in the vendor's own origin.",
		integrity: "Cross-origin frame: its content is governed by the vendor's origin and policy, not this page.",
	},
	{
		source: "https://test.blockchyp.com",
		directives: ["frame-src"],
		environments: TEST,
		owner: "Card vendor behind the processor",
		why: "The same inputs for sandbox merchants.",
		integrity: "Cross-origin frame, as above.",
	},
	{
		source: "https://cdn.plaid.com/link/v2/stable/link-initialize.js",
		directives: ["script-src"],
		environments: ALL,
		owner: "Plaid (bank linking)",
		why: "Bank-account linking for the Bank account tab, when the church takes ACH.",
		integrity: "No SRI: Plaid serves a 'stable' channel and publishes no hashes. Exact path pinned.",
	},
	{
		source: "https://cdn.plaid.com/",
		directives: ["frame-src"],
		environments: ALL,
		owner: "Plaid (bank linking)",
		why: "Plaid Link's own frame.",
		integrity: "Cross-origin frame: governed by Plaid's origin and policy, not this page.",
	},
	{
		source: "https://production.plaid.com",
		directives: ["connect-src"],
		environments: ["live"],
		owner: "Plaid (bank linking)",
		why: "Plaid Link's calls for live gifts.",
		integrity: "Data only (no code); live environment only.",
	},
	{
		source: "https://sandbox.plaid.com",
		directives: ["connect-src"],
		environments: TEST,
		owner: "Plaid (bank linking)",
		why: "Plaid Link's calls for sandbox gifts.",
		integrity: "Data only (no code); sandbox and local only.",
	},
];

/** Our own API, which the frame calls with the give session, per environment. */
export const GIVE_FRAME_API_ORIGINS: Record<GiveFrameEnvironment, readonly string[]> = {
	live: ["https://api.1stflock.com"],
	// The sandbox payments host serves the development and demo environments.
	sandbox: ["https://api.dev.1stflock.com", "https://api-demo.1stflock.com"],
	local: ["http://localhost:*", "http://127.0.0.1:*"],
};

/** Who may frame the give frame (every ancestor is checked; see the header). */
export const GIVE_FRAME_ANCESTORS: Record<GiveFrameEnvironment, readonly string[]> = {
	live: ["https:"],
	sandbox: ["https:", "http://localhost:*", "http://127.0.0.1:*"],
	local: ["http://localhost:*", "http://127.0.0.1:*", "https:"],
};

/** The page's own <style> block, exactly as giveFrameHtml writes it (carries the nonce). */
export const GIVE_FRAME_PAGE_STYLE =
	"html,body{margin:0;min-height:100%}body{font-family:system-ui,-apple-system,sans-serif;background:#fff;color:#0a0a0a}@media (prefers-color-scheme:dark){body{background:#0a0a0a;color:#fafafa}}";

const HASH_RE = /^sha(256|384|512)-[A-Za-z0-9+/]{43,86}={0,2}$/;
const NONCE_RE = /^[A-Za-z0-9+/]{22,}={0,2}$/;

function sources(env: GiveFrameEnvironment, directive: InventoryEntry["directives"][number]): string[] {
	return GIVE_FRAME_INVENTORY.filter((e) => e.environments.includes(env) && e.directives.includes(directive)).map(
		(e) => e.source,
	);
}

/**
 * The policy for one response. `nonce` is fresh per response; `styleHashes`
 * are the bundle's constant inline <style> hashes from its SRI manifest.
 */
export function giveFramePolicy(env: GiveFrameEnvironment, nonce: string, styleHashes: readonly string[]): string {
	if (!NONCE_RE.test(nonce)) throw new Error("give frame: bad nonce");
	const hashes = styleHashes.filter((h) => HASH_RE.test(h)).map((h) => `'${h}'`);
	const directives: Array<[string, string[]]> = [
		["default-src", ["'none'"]],
		["script-src", [`'nonce-${nonce}'`, ...sources(env, "script-src")]],
		// style-src is the fallback for browsers without style-src-elem/-attr.
		["style-src", [`'nonce-${nonce}'`, ...hashes]],
		["style-src-elem", [`'nonce-${nonce}'`, ...hashes]],
		["style-src-attr", ["'unsafe-inline'"]],
		["connect-src", [...GIVE_FRAME_API_ORIGINS[env], ...sources(env, "connect-src")]],
		["frame-src", sources(env, "frame-src")],
		["img-src", ["'none'"]],
		["font-src", ["'none'"]],
		["form-action", ["'none'"]],
		["base-uri", ["'none'"]],
		["object-src", ["'none'"]],
		["frame-ancestors", [...GIVE_FRAME_ANCESTORS[env]]],
	];
	return directives.map(([name, values]) => `${name} ${values.join(" ")}`).join("; ");
}

/** A fresh nonce: 128 random bits, base64. */
export function newNonce(): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	let s = "";
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s);
}

/** The constant inline-style hashes a manifest names; anything malformed is dropped. */
export function manifestStyleHashes(manifest: Record<string, unknown>): string[] {
	const raw = manifest.inline_style_hashes;
	if (!Array.isArray(raw)) return [];
	return raw.filter((h): h is string => typeof h === "string" && HASH_RE.test(h)).slice(0, 16);
}
