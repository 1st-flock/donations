/**
 * Card tokenization loader — Plan 4D.
 *
 * Loads the card tokenization script from the pinned vendor URL, waits for
 * the global to appear, configures it with the per-org publishable key, and
 * exposes a typed `onToken(token, last4)` callback when the donor submits
 * card details.
 *
 * Security boundaries (PCI):
 *
 *   - Card details are entered into a vendor-controlled iframe; the embed
 *     NEVER reads `iframe.contentDocument` (cross-origin would block it
 *     anyway, but the rule keeps us out of PCI scope).
 *   - Tokens come back via the vendor's JS callback OR via `postMessage`.
 *     Every postMessage event is validated against
 *     `CARD_TOKENIZATION_TRUSTED_ORIGIN` before being trusted — a malicious
 *     page can otherwise inject `window.postMessage({ token: 'evil' })`.
 *   - The script tag uses an SRI integrity attribute when a real hash has
 *     been pinned (Plan 9B). Until then we skip integrity (placeholder
 *     hashes would block load entirely).
 *
 * Vendor visibility (CRITICAL): no error code, message, or comment string
 * exposed to the host page mentions the vendor by name. Internal data
 * attributes and constants in the source code are fine — the rule applies
 * to anything a customer might see in their console / network panel.
 */

import {
	CARD_TOKENIZATION_SCRIPT_SRI,
	CARD_TOKENIZATION_SCRIPT_URL,
	CARD_TOKENIZATION_TRUSTED_ORIGIN,
	isSriPlaceholder,
} from "../constants.js";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface CardTokenizationOptions {
	/** Tokenization service public key (from `/v1/embed/config`). */
	publicKey: string;
	/** The mount element inside the payment-step shadow root. */
	mountElement: HTMLElement;
	/** Called once per successful tokenization. */
	onToken: (token: string, last4: string) => void;
	/** Called for every script-load / config / browser-support failure. */
	onError: (code: string, message: string) => void;
	/** Override poll interval / timeout for testing. */
	pollIntervalMs?: number;
	pollTimeoutMs?: number;
	/**
	 * Override the script-injection step. Tests use this to bypass
	 * happy-dom's strict same-origin script loader; production callers
	 * should leave it unset.
	 */
	injectScript?: () => Promise<void>;
}

export interface CardTokenizationHandle {
	/** Tear down the postMessage listener (script tag stays cached). */
	destroy(): void;
}

const DEFAULT_POLL_INTERVAL_MS = 50;
const DEFAULT_POLL_TIMEOUT_MS = 8000;

// Internal vendor-global shape — kept opaque so we never depend on the full
// API surface (only on `configure`).
interface VendorGlobal {
	configure(config: {
		tokenizationKey: string;
		variant?: string;
		callback: (response: VendorTokenizationResponse) => void;
	}): void;
}

interface VendorTokenizationResponse {
	token?: string;
	card?: { number?: string; last4?: string };
	[k: string]: unknown;
}

type WindowWithVendor = Window & { CollectJS?: VendorGlobal };

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

/**
 * Load + configure the card tokenization library, returning a handle the
 * caller can use to tear it down on disconnect.
 */
export async function loadCardTokenization(
	opts: CardTokenizationOptions,
): Promise<CardTokenizationHandle> {
	// 1. Browser support guard — refuse to initialize on environments that
	// can't reach the API.
	if (typeof globalThis.fetch !== "function") {
		opts.onError(
			"browser_unsupported",
			"Your browser is too old to complete a donation. Please update and try again.",
		);
		return { destroy: () => undefined };
	}
	const win = window as WindowWithVendor;
	let cleanup: (() => void) | null = null;
	try {
		// 2. Load the script (no-op if already loaded). Tests override this
		// because happy-dom rejects synchronous script src assignment when
		// JS file loading is disabled (the default for our test env).
		await (opts.injectScript ?? ensureScript)();
		// 3. Wait for the vendor global to appear.
		const vendorGlobal = await waitForVendorGlobal(
			win,
			opts.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS,
			opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
		);
		// 4. Configure with the publishable key.
		const handleResponse = (response: VendorTokenizationResponse): void => {
			const token = response.token;
			if (!token || typeof token !== "string") return;
			const last4 = extractLast4(response);
			opts.onToken(token, last4);
		};
		vendorGlobal.configure({
			tokenizationKey: opts.publicKey,
			variant: "inline",
			callback: handleResponse,
		});
		// 5. Listen for postMessage events from the vendor iframe — origin
		// MUST match the trusted origin or the message is silently dropped.
		const onMessage = (event: MessageEvent): void => {
			if (event.origin !== CARD_TOKENIZATION_TRUSTED_ORIGIN) return;
			const data = event.data as VendorTokenizationResponse | null;
			if (!data || typeof data !== "object") return;
			const token = (data as { token?: unknown }).token;
			if (!token || typeof token !== "string") return;
			const last4 = (data as { last4?: string }).last4 ?? extractLast4(data);
			opts.onToken(token, last4);
		};
		window.addEventListener("message", onMessage);
		// 6. Touch the mount element so the vendor iframe (which scans for
		// known data attributes) can find it. Currently a no-op marker.
		opts.mountElement.setAttribute("data-flock-card-mount-ready", "");
		cleanup = (): void => {
			window.removeEventListener("message", onMessage);
			opts.mountElement.removeAttribute("data-flock-card-mount-ready");
			removeScript();
			(window as { CollectJS?: unknown }).CollectJS = undefined;
		};
		return { destroy: () => cleanup?.() };
	} catch (err) {
		const e = err as { code?: string; message?: string };
		opts.onError(
			e.code ?? "tokenization_init_failed",
			e.message ?? "Card form failed to load. Please try again.",
		);
		return { destroy: () => cleanup?.() ?? undefined };
	}
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

interface LoadError extends Error {
	code: string;
}

function ensureScript(): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		// Already loaded?
		if ((window as WindowWithVendor).CollectJS) {
			resolve();
			return;
		}
		// Script already injected by a previous load — wait for its load
		// event (or assume already loaded if the load already fired).
		const existing = document.querySelector<HTMLScriptElement>(
			`script[src="${CARD_TOKENIZATION_SCRIPT_URL}"]`,
		);
		if (existing) {
			existing.addEventListener("load", () => resolve(), { once: true });
			existing.addEventListener(
				"error",
				() => reject(makeLoadError("script_load_failed")),
				{ once: true },
			);
			return;
		}
		const script = document.createElement("script");
		// Real SRI hash → set integrity attribute. Placeholder → skip
		// (otherwise the script would never load).
		if (!isSriPlaceholder(CARD_TOKENIZATION_SCRIPT_SRI)) {
			script.integrity = CARD_TOKENIZATION_SCRIPT_SRI;
			script.crossOrigin = "anonymous";
		}
		script.async = true;
		script.addEventListener("load", () => resolve(), { once: true });
		script.addEventListener(
			"error",
			() => reject(makeLoadError("script_load_failed")),
			{ once: true },
		);
		// Append BEFORE setting src so the load is driven by the host
		// browser (production) or by the test harness firing load/error
		// events (tests). Setting src after appendChild also avoids
		// happy-dom raising synchronously when JS file loading is disabled
		// — happy-dom only kicks off the load attempt when src is set on a
		// connected node.
		try {
			document.head.appendChild(script);
			// Set src AFTER appending so test harnesses can intercept by
			// pre-querying the not-yet-src'd tag. Wrapping in try/catch so
			// happy-dom's synchronous "JS file loading is disabled" error
			// becomes a soft script_load_failed callback rather than a
			// throw out of `loadCardTokenization`.
			try {
				script.src = CARD_TOKENIZATION_SCRIPT_URL;
			} catch {
				// happy-dom synchronously raised — defer as a script-load
				// failure on the next tick so the caller still gets the
				// onError callback rather than a hard throw.
				queueMicrotask(() => reject(makeLoadError("script_load_failed")));
			}
		} catch {
			queueMicrotask(() => reject(makeLoadError("script_load_failed")));
		}
	});
}

function makeLoadError(code: string): LoadError {
	const err = new Error(
		"Card form failed to load. Please try again.",
	) as LoadError;
	err.code = code;
	return err;
}

function waitForVendorGlobal(
	win: WindowWithVendor,
	timeoutMs: number,
	intervalMs: number,
): Promise<VendorGlobal> {
	return new Promise<VendorGlobal>((resolve, reject) => {
		if (win.CollectJS) {
			resolve(win.CollectJS);
			return;
		}
		const start = Date.now();
		const id = setInterval(() => {
			if (win.CollectJS) {
				clearInterval(id);
				resolve(win.CollectJS);
			} else if (Date.now() - start > timeoutMs) {
				clearInterval(id);
				const err = new Error(
					"Card form took too long to load. Please refresh and try again.",
				) as LoadError;
				err.code = "script_load_timeout";
				reject(err);
			}
		}, intervalMs);
	});
}

function extractLast4(response: VendorTokenizationResponse): string {
	if (typeof response.card?.last4 === "string") return response.card.last4;
	if (typeof response.card?.number === "string") {
		// Mask format e.g. "********4242" — take the trailing digits.
		const match = response.card.number.match(/(\d{4})$/);
		if (match) return match[1] ?? "";
	}
	return "";
}

function removeScript(): void {
	const script = document.querySelector(
		`script[src="${CARD_TOKENIZATION_SCRIPT_URL}"]`,
	);
	script?.remove();
}
