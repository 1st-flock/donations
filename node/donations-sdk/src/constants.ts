/**
 * Cross-cutting constants for the embed: tokenization script URLs, default
 * API base URL, and the embed-version sent in API request headers.
 *
 * Vendor-visibility note: the URLs below intentionally point to vendor
 * domains because we cannot self-host the tokenization scripts (PCI scope
 * is preserved by the iframe sandbox the vendor script renders into).
 * The vendor names MUST NEVER appear in user-visible text per 1st Flock's
 * vendor-neutrality policy: customer-facing strings always say "card" /
 * "bank transfer", never the processor or bank-link service brand.
 *
 * SRI integrity is intentionally NOT applied to these vendor scripts:
 * neither vendor publishes immutable, versioned SRI hashes for their
 * tokenization JS — the bytes can change at any time. Pinning a hash
 * that doesn't match the served bytes would break tokenization for
 * every donor. Cross-origin defense relies on the vendor TLS cert pin
 * + the postMessage origin check below (CARD_TOKENIZATION_TRUSTED_ORIGIN).
 */

export const EMBED_VERSION = "2.0.0";

/** Card tokenization script URL — vendor iframe loader (captcha-bundled). */
export const CARD_TOKENIZATION_SCRIPT_URL =
	"https://staxjs.staxpayments.com/staxjs-captcha.js";

/**
 * SRI for the card tokenization script. Empty string by design: the vendor
 * does not publish stable hashes (see file header). The script tag is
 * loaded WITHOUT an integrity attribute; defense relies on the trusted-
 * origin postMessage check (CARD_TOKENIZATION_TRUSTED_ORIGIN below).
 */
export const CARD_TOKENIZATION_SCRIPT_SRI = "";

/** Bank-link script URL — vendor JS loader. */
export const BANK_LINK_SCRIPT_URL =
	"https://cdn.plaid.com/link/v2/stable/link-initialize.js";

/**
 * SRI for the bank-link script. Empty string by design: the vendor does
 * not publish stable hashes (see file header). The script tag is loaded
 * WITHOUT an integrity attribute.
 */
export const BANK_LINK_SCRIPT_SRI = "";

/**
 * Allowed origin for postMessage from the card tokenization iframe. We
 * verify event.origin against this string before trusting any token
 * payload — without origin verification a malicious page could inject a
 * fake token via window.postMessage.
 */
export const CARD_TOKENIZATION_TRUSTED_ORIGIN =
	"https://staxjs.staxpayments.com";

/** Default backend API base URL. Overridable via BackendClient options. */
export const DEFAULT_API_BASE_URL = "https://api.1stflock.com";

/**
 * True when the SRI hash should be skipped on the script tag. Currently
 * this is whenever the constant is empty — the vendor scripts above don't
 * publish stable SRI hashes, so we never set integrity on them. Kept as
 * a function (not inline) so callers stay decoupled from the policy.
 */
export function isSriPlaceholder(sri: string): boolean {
	return sri === "" || sri.startsWith("sha384-PLACEHOLDER");
}
