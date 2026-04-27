/**
 * "Classic" theme preset — restrained traditional look. Lighter palette,
 * solid borders, sans-serif display font. Suited for established orgs that
 * prefer formal typography over the "modern" gradient hero.
 */

import type { Preset } from "../theme-resolver";

export const classicPreset: Preset = {
	name: "classic",
	tokens: {
		"--flock-primary": "#1d4ed8",
		"--flock-primary-foreground": "#ffffff",
		"--flock-accent": "#0f172a",
		"--flock-accent-foreground": "#ffffff",
		"--flock-surface": "#ffffff",
		"--flock-surface-foreground": "#111827",
		"--flock-card": "#f9fafb",
		"--flock-card-foreground": "#111827",
		"--flock-border": "#d1d5db",
		"--flock-radius": "6px",
		"--flock-font-display": '"Helvetica Neue", Helvetica, Arial, sans-serif',
		"--flock-font-body": '"Helvetica Neue", Helvetica, Arial, sans-serif',
		"--flock-hero-gradient": "#1d4ed8",
		"--flock-card-shadow":
			"0 1px 3px rgba(17, 24, 39, 0.08), 0 1px 2px rgba(17, 24, 39, 0.04)",
		"--flock-currency-font-variant": "tabular-nums",
	},
};
