/**
 * SDK-load environment detection — figures out whether the bundle is
 * loaded from the live CDN (`payments.1stflock.com`) or the sandbox CDN
 * (`sandbox.payments.1stflock.com`), and surfaces the result so callers
 * can branch on it.
 *
 * Detection algorithm (per design):
 *
 *   - If the loading script's hostname starts with `sandbox.payments.`
 *     → `"sandbox"` (expects `pk_test_*` publishable keys).
 *   - If the loading script's hostname starts with `payments.`
 *     → `"live"` (expects `pk_live_*` publishable keys).
 *   - Anything else (localhost dev, legacy `embed.1stflock.com`, custom
 *     host, server-side import where there is no script URL) →
 *     `"unknown"`. The publishable-key prefix is the source of truth in
 *     that case; an unsupplied key surfaces a clear error.
 *
 * Cross-mismatch enforcement (for example loading from `sandbox.payments.*`
 * but passing a `pk_live_*` key, or vice versa) is intentional and lives
 * in {@link assertKeyMatchesEmbedEnvironment} so the caller gets one
 * consistent error message regardless of how the embed is mounted.
 *
 * The platform API host stays `https://api.1stflock.com` regardless of
 * which CDN loaded the SDK. Customer code never assembles API URLs from
 * this module; it only switches behavior based on the resolved
 * environment.
 */

/**
 * Resolved CDN-load environment for this bundle.
 *
 * - `"live"` — loaded from `https://payments.1stflock.com/...`
 * - `"sandbox"` — loaded from `https://sandbox.payments.1stflock.com/...`
 * - `"unknown"` — loaded from a host we can't classify (localhost,
 *   legacy `embed.1stflock.com`, custom dev domain, or server-side
 *   import where there is no script URL). Callers must rely on the
 *   publishable-key prefix to decide live vs. test.
 */
export type EmbedEnvironment = "live" | "sandbox" | "unknown";

/**
 * Live and sandbox CDN host prefixes — single source of truth used
 * across the SDK so customer-facing error messages stay aligned with
 * the published install instructions.
 */
export const LIVE_CDN_HOST_PREFIX = "payments.";
export const SANDBOX_CDN_HOST_PREFIX = "sandbox.payments.";

/** The two published CDN hosts. */
export const LIVE_CDN_HOST = "payments.1stflock.com";
export const SANDBOX_CDN_HOST = "sandbox.payments.1stflock.com";

/** Documented script URL for the live CDN. Surfaced in error messages. */
export const LIVE_CDN_SCRIPT_URL = "https://payments.1stflock.com/v1.js";
/** Documented script URL for the sandbox CDN. Surfaced in error messages. */
export const SANDBOX_CDN_SCRIPT_URL =
	"https://sandbox.payments.1stflock.com/v1.js";

/**
 * Pure helper — classify a script URL into an
 * {@link EmbedEnvironment}. Exported for unit tests; runtime callers
 * should prefer {@link detectEmbedEnvironment} which reads the URL off
 * the global script context for them.
 */
export function classifyScriptUrl(scriptUrl: string | null): EmbedEnvironment {
	if (!scriptUrl) return "unknown";
	let host: string;
	try {
		host = new URL(scriptUrl).host;
	} catch {
		// A relative or otherwise un-parseable URL — fall back to
		// "unknown" rather than throwing. The publishable-key prefix
		// will resolve the environment in that case.
		return "unknown";
	}
	// The two published CDN hosts exactly: a church's own `payments.*` host
	// (or any look-alike) is not ours and enforces nothing.
	if (host === SANDBOX_CDN_HOST) return "sandbox";
	if (host === LIVE_CDN_HOST) return "live";
	return "unknown";
}

/**
 * Inspect the runtime environment to figure out where this bundle was
 * loaded from. Reads `document.currentScript?.src` first (covers the
 * IIFE bundle loaded via `<script src>`); falls back to the optional
 * `importMetaUrl` hint when the SDK is loaded as an ESM bundle.
 *
 * @param importMetaUrl - Optional `import.meta.url` value supplied by
 *   the calling module. Bundlers replace `import.meta.url` at the call
 *   site, so each entry point is responsible for forwarding its own.
 *   Pass `undefined` to skip the ESM detection branch entirely (e.g.
 *   for tests that want to exercise pure `<script>`-tag detection).
 * @returns The resolved environment.
 */
export function detectEmbedEnvironment(
	importMetaUrl?: string,
): EmbedEnvironment {
	// IIFE / classic <script src=…> path. happy-dom + jsdom both
	// populate `document.currentScript` while a synchronous script tag
	// is executing; in our case the document object is always defined
	// when the SDK runs (it's a browser-only package).
	if (typeof document !== "undefined" && document.currentScript) {
		const src = (document.currentScript as HTMLScriptElement).src ?? null;
		const detected = classifyScriptUrl(src);
		if (detected !== "unknown") return detected;
	}
	if (importMetaUrl) {
		const detected = classifyScriptUrl(importMetaUrl);
		if (detected !== "unknown") return detected;
	}
	// `document.currentScript` is empty for `<script type="module">` (the
	// documented install), for an async script that has finished, and when
	// the element is attached after the script ran. The page's script tags
	// still name the CDN the bundle came from: if they name exactly one of
	// the two, that is the environment.
	if (typeof document !== "undefined") {
		const found = new Set<EmbedEnvironment>();
		for (const script of Array.from(document.scripts)) {
			const env = classifyScriptUrl(script.src || null);
			if (env !== "unknown") found.add(env);
		}
		if (found.size === 1) return [...found][0] as EmbedEnvironment;
	}
	return "unknown";
}

/**
 * Map a CDN-load environment to the publishable-key prefix it expects.
 * The mapping is intentionally narrow — only `"live"` and `"sandbox"`
 * have a one-to-one prefix relationship.
 */
function expectedKeyPrefix(
	env: EmbedEnvironment,
): "pk_live_" | "pk_test_" | null {
	if (env === "live") return "pk_live_";
	if (env === "sandbox") return "pk_test_";
	return null;
}

/**
 * Cross-mismatch enforcement. Called by the embed shell on mount with
 * the resolved {@link EmbedEnvironment} and the donor-supplied
 * publishable key.
 *
 * Behavior:
 *
 *   - Live CDN + `pk_test_*` key → throws (load the sandbox bundle).
 *   - Sandbox CDN + `pk_live_*` key → throws (load the live bundle).
 *   - `unknown` env → no constraint enforced here; the publishable-key
 *     prefix is the source of truth (the donor flow already validates
 *     `pk_(live|test)_*` shape elsewhere).
 *   - Empty key → throws with a clear "key required" message.
 */
export function assertKeyMatchesEmbedEnvironment(
	env: EmbedEnvironment,
	publishableKey: string,
): void {
	if (typeof publishableKey !== "string" || publishableKey === "") {
		throw new Error("<flock-donate>: 'publishable-key' attribute is required.");
	}
	const expected = expectedKeyPrefix(env);
	if (expected === null) {
		// unknown — defer to the publishable-key shape validator that
		// the donor flow already runs.
		return;
	}
	if (publishableKey.startsWith(expected)) return;
	if (env === "sandbox") {
		throw new Error(
			`<flock-donate>: Sandbox SDK cannot use live keys. Load ${LIVE_CDN_SCRIPT_URL} to use a pk_live_* key, or pass a pk_test_* key to the sandbox bundle.`,
		);
	}
	// env === "live"
	throw new Error(
		`<flock-donate>: Live SDK cannot use test keys. Load ${SANDBOX_CDN_SCRIPT_URL} to use a pk_test_* key, or pass a pk_live_* key to the live bundle.`,
	);
}
