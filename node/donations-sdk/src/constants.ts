/**
 * Cross-cutting constants for the embed: the bank-link script URL, the
 * default API base URL, and the embed-version sent in API request headers.
 *
 * No card tokenization script URL lives here. The card form belongs to
 * `@1st-flock/payments`, which loads the payment processor's browser
 * tokenizer; which processor, and so which script, is configuration, never
 * a literal in this package. 1st Flock is payment-processor agnostic: no
 * processor is named in this package, and a donor never sees one
 * (customer-facing strings say "card" / "bank transfer").
 *
 * SRI integrity is intentionally NOT applied to the bank-link script: the
 * vendor does not publish immutable, versioned SRI hashes for its loader —
 * the bytes can change at any time, and a pinned hash that no longer matches
 * would break bank linking for every donor.
 */

export const EMBED_VERSION = "2.0.0";

/** Bank-link script URL — vendor JS loader. */
export const BANK_LINK_SCRIPT_URL =
	"https://cdn.plaid.com/link/v2/stable/link-initialize.js";

/**
 * SRI for the bank-link script. Empty string by design: the vendor does
 * not publish stable hashes (see file header). The script tag is loaded
 * WITHOUT an integrity attribute.
 */
export const BANK_LINK_SCRIPT_SRI = "";

/** Default backend API base URL. Overridable via BackendClient options. */
export const DEFAULT_API_BASE_URL = "https://api.1stflock.com";

/**
 * True when the SRI hash should be skipped on the script tag. Currently
 * this is whenever the constant is empty — the vendor script above doesn't
 * publish stable SRI hashes, so we never set integrity on it. Kept as
 * a function (not inline) so callers stay decoupled from the policy.
 */
export function isSriPlaceholder(sri: string): boolean {
	return sri === "" || sri.startsWith("sha384-PLACEHOLDER");
}
