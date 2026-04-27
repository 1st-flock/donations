/**
 * "Minimal" theme preset — flat, monochrome, no gradients, no shadows. For
 * orgs whose existing site already has heavy branding and they want the
 * embed to recede into the page.
 */

import type { Preset } from "../theme-resolver";

export const minimalPreset: Preset = {
	name: "minimal",
	tokens: {
		"--flock-primary": "#000000",
		"--flock-primary-foreground": "#ffffff",
		"--flock-accent": "#374151",
		"--flock-accent-foreground": "#ffffff",
		"--flock-surface": "#ffffff",
		"--flock-surface-foreground": "#000000",
		"--flock-card": "#ffffff",
		"--flock-card-foreground": "#000000",
		"--flock-border": "#e5e7eb",
		"--flock-radius": "0px",
		"--flock-font-display": "inherit",
		"--flock-font-body": "inherit",
		"--flock-hero-gradient": "transparent",
		"--flock-card-shadow": "none",
		"--flock-currency-font-variant": "tabular-nums",
	},
};
