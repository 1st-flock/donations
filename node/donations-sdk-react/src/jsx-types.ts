/**
 * JSX module augmentation — teaches TypeScript that
 * `<flock-donate ...>` is a valid intrinsic element when imported by
 * any consumer of `@1st-flock/donations-embed-react`.
 *
 * The augmentation uses `data-` attributes for the SDK-specific keys so
 * React 18+ accepts them without a `key={true}` opt-in. For the
 * subset that map to real HTML attributes (publishable-key, mode, etc.)
 * we declare them as optional `string`s so JSX literals type-check.
 *
 * Consumers normally don't need to import this file — it's automatically
 * pulled in by `index.ts`'s side-effect re-export. Importing
 * `@1st-flock/donations-embed-react/jsx-types` directly is provided so
 * downstream packages (e.g. a docs site) can opt into the JSX
 * augmentation without pulling in the whole `<FlockDonate>` runtime.
 */

import type * as React from "react";

/**
 * Untyped HTML attribute shape for `<flock-donate>` — every attribute
 * is optional `string` (or boolean for true/false toggles JSX permits).
 * We deliberately keep this loose so callers writing raw JSX (e.g.
 * `<flock-donate publishable-key="pk_…" mode="modal" />`) get a
 * type-checked element name without us re-litigating every attribute
 * in two places. Strict typing is provided by the `<FlockDonate>`
 * React wrapper.
 */
export interface FlockDonateAttributes
	extends React.HTMLAttributes<HTMLElement> {
	"publishable-key"?: string;
	mode?: "inline" | "modal" | "drawer";
	"trigger-label"?: string;
	funds?: string;
	"default-fund"?: string;
	/** One-time only — the web component clamps any value to "one-time". */
	frequency?: string;
	/** One-time only — the web component clamps any value to "one-time". */
	"default-frequency"?: string;
	"cover-fees"?: string;
	/** DEPRECATED / ignored — the embed is one-time only. */
	recurring?: string;
	theme?: string;
	"success-mode"?: "inline" | "redirect" | "callback";
	"success-url"?: string;
	"suggested-amounts"?: string;
	"min-amount"?: string;
	"max-amount"?: string;
	language?: string;
	"data-no-analytics"?: string;
}

declare module "react" {
	namespace JSX {
		interface IntrinsicElements {
			"flock-donate": React.DetailedHTMLProps<
				FlockDonateAttributes,
				HTMLElement
			>;
		}
	}
}
