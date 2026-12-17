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
 * every donor. What protects the card data is that the card number and
 * security code are entered only in the vendor's own iframes, served over
 * TLS from the vendor's origin, and the token comes back through the vendor
 * script's in-page call. This SDK receives no postMessage from those iframes
 * and so has no message origin to check.
 */

export const EMBED_VERSION = "2.0.0";

/** Card tokenization script URL — vendor iframe loader (captcha-bundled). */
export const CARD_TOKENIZATION_SCRIPT_URL =
	"https://staxjs.staxpayments.com/staxjs-captcha.js";

/**
 * SRI for the card tokenization script. Empty string by design: the vendor
 * does not publish stable hashes (see file header). The script tag is
 * loaded WITHOUT an integrity attribute (see the file header for what
 * protects the card data instead).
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
 * The origin the card tokenization iframes are served from, for a page's
 * Content-Security-Policy (`frame-src`, `script-src`). The SDK itself does
 * not listen for messages from it: the token is returned by the vendor
 * script's in-page call, not by postMessage.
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
