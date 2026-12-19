/**
 * Where the card tokenizer comes from.
 *
 * 1st Flock is payment-processor agnostic: the embed names no processor and
 * holds no tokenizer URL. The API returns the tokenizer's script URL and the
 * window global it defines beside the tokenization key
 * (`card_tokenizer_script_url`, `card_tokenizer_global` on `/v1/embed/config`
 * and the session response), and this module hands them to the card form
 * (`@1st-flock/payments`, via `DonationProvider`'s `processorSdk`).
 *
 * A missing or malformed value gives `undefined`. The card form then shows its
 * own "couldn't load the payment form" message (no processor named) and loads
 * no script, rather than the embed throwing or loading a script from an
 * unexpected place.
 */

export interface TokenizerFields {
	card_tokenizer_script_url?: string | null;
	card_tokenizer_global?: string | null;
}

export interface ProcessorSdk {
	scriptUrl: string;
	globalName: string;
}

const GLOBAL_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

function isAllowedScriptUrl(value: string): boolean {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	if (url.protocol === "https:") return true;
	return url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
}

export function processorSdkFrom(
	fields: TokenizerFields,
): ProcessorSdk | undefined {
	const scriptUrl = fields.card_tokenizer_script_url;
	const globalName = fields.card_tokenizer_global;
	if (typeof scriptUrl !== "string" || typeof globalName !== "string") {
		return undefined;
	}
	if (!isAllowedScriptUrl(scriptUrl) || !GLOBAL_NAME.test(globalName)) {
		return undefined;
	}
	return { scriptUrl, globalName };
}
