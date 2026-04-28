/**
 * `@1st-flock/donations-embed` — public entry point.
 *
 * Importing this module (or loading the IIFE bundle via <script src>)
 * registers all custom elements that ship in this package:
 *
 *   - <flock-donate>          — the main embeddable donation flow shell
 *   - <flock-donate-portal>   — modal/drawer overlay used by <flock-donate>
 *   - <flock-donation-provider> — Lit context provider for donor flow state
 *
 * The donor flow steps themselves arrive in Plan 4C; this module already
 * wires up the shell, theme system, and render-mode dispatch so embedded
 * pages render correctly per render mode (with placeholder content).
 */

// Side-effect imports — these register the custom elements at load time.
// `flock-donate.js` transitively imports every step + the router + the config
// host so simply loading this entry point registers all 13 custom elements.
import "./flock-donate.js";

// Public re-exports for TypeScript consumers (bundler users).
export { FlockDonate } from "./flock-donate.js";
export { FlockDonatePortal } from "./render-modes/portal.js";
export {
	FlockDonationProvider,
	createDefaultState,
	donationContext,
	deriveEnvironment,
	isValidPublishableKey,
	type DonationFlowState,
	type DonationFrequency,
	type DonationStep,
	type DonationStatus,
	type DonationEnvironment,
	type DonorAddress,
	type DonorInfo,
	type PaymentMethodKind,
} from "./contexts/donation-context.js";
export {
	createDefaultConfig,
	donationConfigContext,
	type DonationFlowConfig,
	type FlockFund,
} from "./contexts/config-context.js";
export { FlockDonateConfigHost } from "./contexts/config-host.js";
export { FlockStepRouter, STEP_TAGS } from "./steps/step-router.js";
export {
	resolveTheme,
	getPreset,
	FLOCK_TOKENS,
	type Preset,
	type PresetName,
	type HubThemeJson,
	type ResolveThemeOptions,
} from "./theme/theme-resolver.js";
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
	type ConfirmRecurringSchedule,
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
	loadCardTokenization,
	type CardTokenizationOptions,
	type CardTokenizationHandle,
} from "./tokenization/card-tokenization.js";
export {
	loadBankTokenization,
	type BankTokenizationOptions,
	type BankTokenizationHandle,
} from "./tokenization/bank-tokenization.js";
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
