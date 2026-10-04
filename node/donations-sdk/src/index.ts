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

// Public re-exports for TypeScript consumers (bundler users).
export { FlockDonate } from "./flock-donate.js";
export {
	GIVE_MESSAGES,
	mountGiveFrame,
	readGiveFrameParams,
	type GiveFrameMount,
	type GiveFrameOptions,
	type GiveFrameParams,
	type GiveFrameParamsResult,
} from "./give-frame.js";
export type { ThemeMode } from "./react-mount.js";
export {
	BackendClient,
	ApiError,
	type EmbedConfig,
	type EmbedFund,
	type EmbedOrg,
	type EmbedRates,
	type EmbedTax,
	type SessionCreateInput,
	type SessionCreated,
	type ConfirmInput,
	type ConfirmResponse,
	type ConfirmPayment,
	type ConfirmPaymentMethod,
	type ConfirmAddress,
	type ConfirmDonor,
	type ConfirmAllocation,
	type FundList,
	type ApiErrorInit,
	type BackendClientOptions,
} from "./api/backend-client.js";
export {
	emitDonationEvent,
	type FlockDonationEvent,
	type FlockDonationOpenedDetail,
	type FlockDonationStepDetail,
	type FlockDonationCompleteDetail,
	type FlockDonationFailedDetail,
	type FlockDonationClosedDetail,
	type EventDetailMap,
	type EventDetail,
} from "./events.js";
export {
	CARD_TOKENIZATION_SCRIPT_URL,
	CARD_TOKENIZATION_SCRIPT_SRI,
	BANK_LINK_SCRIPT_URL,
	BANK_LINK_SCRIPT_SRI,
	CARD_TOKENIZATION_TRUSTED_ORIGIN,
	DEFAULT_API_BASE_URL,
	EMBED_VERSION,
} from "./constants.js";
export {
	type EmbedEnvironment,
	LIVE_CDN_HOST_PREFIX,
	SANDBOX_CDN_HOST_PREFIX,
	LIVE_CDN_SCRIPT_URL,
	SANDBOX_CDN_SCRIPT_URL,
	assertKeyMatchesEmbedEnvironment,
	classifyScriptUrl,
	detectEmbedEnvironment,
} from "./sdk-environment.js";
