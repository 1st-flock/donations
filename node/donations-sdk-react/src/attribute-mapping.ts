/**
 * Attribute mapping — translate the React component's camelCase props
 * into the kebab-case HTML attributes the underlying `<flock-donate>`
 * web component expects.
 *
 * Boolean attributes follow HTML conventions: `true` writes the
 * attribute (with a `"true"` value to interop with the web component's
 * "loose boolean" converter that accepts the literal string "false" to
 * disable), `false` REMOVES the attribute. The web component reads
 * "absent" as "default" — so passing `coverFees={false}` actually emits
 * `cover-fees="false"` rather than removing the attribute, since the
 * component defaults to true and the donor's intent is to opt out.
 *
 * Comma-list attributes accept either a string (already comma-joined)
 * or an array of strings (we join here).
 */

import type { CSSProperties, HTMLAttributes, ReactNode } from "react";

/** Render mode for the embed. Mirrors the web component's `mode` attr. */
export type FlockDonateMode = "inline" | "modal" | "drawer";

/** Theme preset name. Mirrors `<flock-donate>`'s `theme` attribute. */
export type FlockDonateTheme = "modern" | "minimal" | "classic" | "playful";

/** Success-mode for the post-donation flow. */
export type FlockDonateSuccessMode = "inline" | "redirect" | "callback";

/**
 * Frequency identifiers accepted by the embed. The embed is one-time
 * only — embed donors are guests, so a recurring schedule created here
 * would belong to nobody (no way to view, update, or cancel it). The
 * web component clamps any other value to `"one-time"`.
 */
export type FlockDonateFrequency = "one-time";

/**
 * The web component's customer-facing attributes, expressed as React
 * props. The `recurring` attribute is intentionally NOT exposed: the
 * embed is one-time only, and the web component ignores that attribute.
 */
export interface FlockDonateAttributeProps {
	/** REQUIRED — `pk_live_…` or `pk_test_…` publishable key. */
	publishableKey: string;
	/** Render mode. Defaults to `"inline"`. */
	mode?: FlockDonateMode;
	/** Trigger button label (modal/drawer modes). Defaults to `"Give"`. */
	triggerLabel?: string;
	/**
	 * Comma-separated fund IDs OR an array of fund IDs. Empty string /
	 * empty array hides the picker; omit (or pass `null`) to use the
	 * organization's default funds.
	 */
	funds?: string | string[] | null;
	/** Default selected fund ID. */
	defaultFund?: string | null;
	/**
	 * One-time only. Accepted for back-compat; the web component clamps
	 * any supplied value to `"one-time"` (recurring tokens are never
	 * forwarded into the flow).
	 */
	frequency?: string | FlockDonateFrequency[];
	/**
	 * One-time only. Accepted for back-compat; the web component clamps
	 * any supplied value to `"one-time"`.
	 */
	defaultFrequency?: FlockDonateFrequency;
	/** Whether the cover-fees toggle is enabled. Defaults to `true`. */
	coverFees?: boolean;
	/** Theme preset. Defaults to `"modern"`. */
	theme?: FlockDonateTheme;
	/** Behaviour after a successful donation. Defaults to `"inline"`. */
	successMode?: FlockDonateSuccessMode;
	/** URL to redirect to in `successMode="redirect"`. */
	successUrl?: string | null;
	/**
	 * Comma-separated dollar amounts OR an array of dollars (NOT cents)
	 * to render as suggested-amount pills.
	 */
	suggestedAmounts?: string | number[] | null;
	/** Minimum donation amount in dollars (NOT cents). Defaults to `1`. */
	minAmount?: number;
	/** Maximum donation amount in dollars (NOT cents). */
	maxAmount?: number | null;
	/** BCP-47 language tag. Defaults to `"en"`. */
	language?: string;
	/**
	 * Suppress the 5 host CustomEvents. The wrapper sets the
	 * `data-no-analytics` HTML attribute; the web component then drops
	 * every event in the stream.
	 */
	noAnalytics?: boolean;
}

/** A single attribute mapping description. */
interface AttributeMapping {
	/** React prop name (camelCase). */
	prop: keyof FlockDonateAttributeProps;
	/** HTML attribute name written onto the DOM. */
	attribute: string;
	/** How to translate the prop value into an attribute string / removal. */
	kind: "string" | "boolean" | "number" | "comma-list";
}

/**
 * The full ordered list of mappings. Driving everything off this single
 * table keeps the React surface and the underlying web component's
 * attribute set in lockstep — adding an attribute requires exactly one
 * row here plus a row in the prop interface above.
 */
export const ATTRIBUTE_MAPPINGS: readonly AttributeMapping[] = [
	{ prop: "publishableKey", attribute: "publishable-key", kind: "string" },
	{ prop: "mode", attribute: "mode", kind: "string" },
	{ prop: "triggerLabel", attribute: "trigger-label", kind: "string" },
	{ prop: "funds", attribute: "funds", kind: "comma-list" },
	{ prop: "defaultFund", attribute: "default-fund", kind: "string" },
	{ prop: "frequency", attribute: "frequency", kind: "comma-list" },
	{ prop: "defaultFrequency", attribute: "default-frequency", kind: "string" },
	{ prop: "coverFees", attribute: "cover-fees", kind: "boolean" },
	{ prop: "theme", attribute: "theme", kind: "string" },
	{ prop: "successMode", attribute: "success-mode", kind: "string" },
	{ prop: "successUrl", attribute: "success-url", kind: "string" },
	{
		prop: "suggestedAmounts",
		attribute: "suggested-amounts",
		kind: "comma-list",
	},
	{ prop: "minAmount", attribute: "min-amount", kind: "number" },
	{ prop: "maxAmount", attribute: "max-amount", kind: "number" },
	{ prop: "language", attribute: "language", kind: "string" },
	{ prop: "noAnalytics", attribute: "data-no-analytics", kind: "boolean" },
] as const;

/**
 * Translate a single prop value into an HTML attribute string, or
 * `null` when the attribute should be omitted entirely. Returning `null`
 * lets the caller distinguish "remove the attribute" from "set it to
 * the empty string".
 */
export function valueToAttribute(
	kind: AttributeMapping["kind"],
	value: unknown,
): string | null {
	if (value === undefined || value === null) {
		return null;
	}
	switch (kind) {
		case "string":
			return typeof value === "string" ? value : String(value);
		case "boolean":
			// Boolean semantics:
			//   coverFees={true}  → cover-fees="true"
			//   coverFees={false} → attribute REMOVED
			//   coverFees omitted → attribute REMOVED
			// The web component's looseBooleanConverter reads "absent"
			// as `false`, so removing the attribute on `false` matches
			// the donor's intent without us having to emit the literal
			// string "false". Non-boolean truthy values stringify (a
			// caller passing `coverFees={"true"}` likely meant the
			// attribute string form).
			if (typeof value === "boolean") {
				return value ? "true" : null;
			}
			return String(value);
		case "number":
			if (typeof value === "number") {
				if (!Number.isFinite(value)) return null;
				return value.toString(10);
			}
			return String(value);
		case "comma-list":
			if (Array.isArray(value)) {
				return value.map((s) => String(s)).join(",");
			}
			return String(value);
		default:
			return String(value);
	}
}

/**
 * Build the bag of HTML attributes to spread onto the
 * `<flock-donate>` element. Drops keys whose mapping returned `null`
 * so React removes the attribute from the DOM.
 *
 * The returned object also includes any standard HTML attributes the
 * caller forwarded (className, style, id, ...) so the wrapper is
 * spread-friendly.
 */
export function propsToAttributes(
	props: FlockDonateAttributeProps & {
		className?: string;
		style?: CSSProperties;
		id?: string;
		children?: ReactNode;
	} & Pick<HTMLAttributes<HTMLElement>, "className" | "style" | "id">,
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const mapping of ATTRIBUTE_MAPPINGS) {
		const value = props[mapping.prop];
		const attr = valueToAttribute(mapping.kind, value);
		if (attr !== null) {
			out[mapping.attribute] = attr;
		}
	}
	return out;
}
