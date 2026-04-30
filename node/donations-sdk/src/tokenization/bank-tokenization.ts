/**
 * Bank-link tokenization loader — Plan 4D.
 *
 * Loads the bank-link script from the pinned vendor URL, waits for the
 * global to appear, calls the vendor's `create({ token, ...callbacks })`
 * factory, and returns a handle the caller can `open()` on click.
 *
 * Vendor visibility (CRITICAL): no error code, message, or comment string
 * exposed to the host page mentions the vendor by name. Internal data
 * attributes and constants in the source code are fine — the rule applies
 * to anything a customer might see in their console / network panel.
 *
 * The `@plaid/link-initialize` npm package is intentionally NOT installed —
 * it must be loaded lazily from the CDN so we don't bundle vendor code
 * (and to comply with their TOS).
 */

import {
	BANK_LINK_SCRIPT_SRI,
	BANK_LINK_SCRIPT_URL,
	isSriPlaceholder,
} from "../constants.js";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface BankTokenizationOptions {
	/** Bank-link initialization token (from `/v1/embed/sessions` with ach=true). */
	linkToken: string;
	/** The element the donor clicks to open the bank-link UI. */
	triggerElement: HTMLElement;
	/** Called once on successful bank linking. */
	onSuccess: (publicToken: string, accountId: string) => void;
	/**
	 * Called when the donor exits the bank-link UI. `errorCode` is non-null
	 * when the exit was due to a failure; `null` indicates a clean cancel.
	 */
	onExit: (errorCode: string | null, message: string | null) => void;
	/** Override poll interval / timeout for testing. */
	pollIntervalMs?: number;
	pollTimeoutMs?: number;
	/** Override the script-injection step (tests). */
	injectScript?: () => Promise<void>;
}

export interface BankTokenizationHandle {
	open(): void;
	destroy(): void;
}

const DEFAULT_POLL_INTERVAL_MS = 50;
const DEFAULT_POLL_TIMEOUT_MS = 8000;

// ---------------------------------------------------------------------------
// Internals: opaque vendor types
// ---------------------------------------------------------------------------

interface VendorBankLinkConfig {
	token: string;
	onSuccess: (publicToken: string, metadata: VendorBankLinkSuccessMeta) => void;
	onExit: (err: VendorBankLinkExitError | null, metadata: unknown) => void;
}

interface VendorBankLinkSuccessMeta {
	account_id?: string;
	accounts?: Array<{ id: string }>;
	[k: string]: unknown;
}

interface VendorBankLinkExitError {
	error_code?: string;
	error_message?: string;
	[k: string]: unknown;
}

interface VendorBankLinkHandler {
	open(): void;
	destroy?(): void;
	exit?(): void;
}

interface VendorBankLinkGlobal {
	create(config: VendorBankLinkConfig): VendorBankLinkHandler;
}

type WindowWithVendor = Window & { Plaid?: VendorBankLinkGlobal };

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export async function loadBankTokenization(
	opts: BankTokenizationOptions,
): Promise<BankTokenizationHandle> {
	const noopHandle: BankTokenizationHandle = {
		open: () => undefined,
		destroy: () => undefined,
	};
	const win = window as WindowWithVendor;
	try {
		await (opts.injectScript ?? ensureScript)();
		const vendor = await waitForVendorGlobal(
			win,
			opts.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS,
			opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
		);
		const handler = vendor.create({
			token: opts.linkToken,
			onSuccess: (publicToken, meta): void => {
				const accountId = meta.account_id ?? meta.accounts?.[0]?.id ?? "";
				opts.onSuccess(publicToken, accountId);
			},
			onExit: (err): void => {
				if (!err) {
					opts.onExit(null, null);
				} else {
					opts.onExit(err.error_code ?? null, err.error_message ?? null);
				}
			},
		});
		let destroyed = false;
		return {
			open: (): void => {
				if (destroyed) return;
				handler.open();
			},
			destroy: (): void => {
				if (destroyed) return;
				destroyed = true;
				handler.destroy?.();
			},
		};
	} catch (err) {
		const e = err as { code?: string; message?: string };
		opts.onExit(
			e.code ?? "tokenization_init_failed",
			e.message ?? "Bank connect failed to load. Please try again.",
		);
		return noopHandle;
	}
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

interface LoadError extends Error {
	code: string;
}

function makeLoadError(code: string): LoadError {
	const err = new Error(
		"Bank connect failed to load. Please try again.",
	) as LoadError;
	err.code = code;
	return err;
}

function ensureScript(): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		if ((window as WindowWithVendor).Plaid) {
			resolve();
			return;
		}
		const existing = document.querySelector<HTMLScriptElement>(
			`script[src="${BANK_LINK_SCRIPT_URL}"]`,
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
		if (!isSriPlaceholder(BANK_LINK_SCRIPT_SRI)) {
			script.integrity = BANK_LINK_SCRIPT_SRI;
			script.crossOrigin = "anonymous";
		}
		script.async = true;
		script.addEventListener("load", () => resolve(), { once: true });
		script.addEventListener(
			"error",
			() => reject(makeLoadError("script_load_failed")),
			{ once: true },
		);
		try {
			document.head.appendChild(script);
			try {
				script.src = BANK_LINK_SCRIPT_URL;
			} catch {
				queueMicrotask(() => reject(makeLoadError("script_load_failed")));
			}
		} catch {
			queueMicrotask(() => reject(makeLoadError("script_load_failed")));
		}
	});
}

function waitForVendorGlobal(
	win: WindowWithVendor,
	timeoutMs: number,
	intervalMs: number,
): Promise<VendorBankLinkGlobal> {
	return new Promise<VendorBankLinkGlobal>((resolve, reject) => {
		if (win.Plaid) {
			resolve(win.Plaid);
			return;
		}
		const start = Date.now();
		const id = setInterval(() => {
			if (win.Plaid) {
				clearInterval(id);
				resolve(win.Plaid);
			} else if (Date.now() - start > timeoutMs) {
				clearInterval(id);
				reject(makeLoadError("script_load_timeout"));
			}
		}, intervalMs);
	});
}
