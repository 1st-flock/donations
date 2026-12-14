/**
 * `@1st-flock/donations-embed` — public entry point.
 *
 * Importing this module (or loading the IIFE bundle via `<script src>`)
 * registers the `<flock-donate>` custom element. The element mounts the
 * SAME React `DonationFlow` from `@1st-flock/donations` that the public
 * donate page uses, guaranteeing visual + behavioral parity between the
 * two surfaces.
 *
 * v1.2.0 architecture: thin Lit shell + React mount in light DOM.
 * See `flock-donate.ts` and `react-mount.tsx` for the wiring.
 */

// Side-effect import — registers <flock-donate> at load time.
import "./flock-donate.js";
import { bootGiveFrameIfAsked } from "./give-frame.js";

// The give frame inside a live-stream player boots itself when its own page
// loaded this bundle (`<script … data-flock-give-frame>`); a no-op anywhere else.
bootGiveFrameIfAsked();

export {
	ApiError,
	type ApiErrorInit,
	BackendClient,
	type BackendClientOptions,
	type ConfirmAddress,
	type ConfirmAllocation,
	type ConfirmDonor,
	type ConfirmInput,
	type ConfirmPayment,
	type ConfirmPaymentMethod,
	type ConfirmResponse,
	type EmbedConfig,
	type EmbedFund,
	type EmbedOrg,
	type EmbedRates,
	type EmbedTax,
	type FundList,
	type SessionCreated,
	type SessionCreateInput,
} from "./api/backend-client.js";
export {
	BANK_LINK_SCRIPT_SRI,
	BANK_LINK_SCRIPT_URL,
	CARD_TOKENIZATION_SCRIPT_SRI,
	CARD_TOKENIZATION_SCRIPT_URL,
	CARD_TOKENIZATION_TRUSTED_ORIGIN,
	DEFAULT_API_BASE_URL,
	EMBED_VERSION,
} from "./constants.js";
export {
	type EventDetail,
	type EventDetailMap,
	emitDonationEvent,
	type FlockDonationClosedDetail,
	type FlockDonationCompleteDetail,
	type FlockDonationEvent,
	type FlockDonationFailedDetail,
	type FlockDonationOpenedDetail,
	type FlockDonationStepDetail,
} from "./events.js";
// Public re-exports for TypeScript consumers (bundler users).
export { FlockDonate } from "./flock-donate.js";
export {
	GIVE_MESSAGES,
	type GiveFrameMount,
	type GiveFrameOptions,
	type GiveFrameParams,
	type GiveFrameParamsResult,
	mountGiveFrame,
	readGiveFrameParams,
} from "./give-frame.js";
export type { ThemeMode } from "./react-mount.js";
export {
	assertKeyMatchesEmbedEnvironment,
	classifyScriptUrl,
	detectEmbedEnvironment,
	type EmbedEnvironment,
	LIVE_CDN_HOST_PREFIX,
	LIVE_CDN_SCRIPT_URL,
	SANDBOX_CDN_HOST_PREFIX,
	SANDBOX_CDN_SCRIPT_URL,
} from "./sdk-environment.js";
