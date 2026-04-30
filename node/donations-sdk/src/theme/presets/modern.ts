/**
 * "Modern" theme preset — the default for `<flock-donate>`. Matches the
 * reference described in spec §6.1:
 *   - Hero: dark linear gradient (#0f172a → #1e293b → #1e3a8a) with subtle
 *     radial-glow accent.
 *   - Display font: serif (Georgia by default).
 *   - Body font: system UI stack.
 *   - Surface: warm off-white #fafaf7, cards #fff with layered shadows.
 *   - Currency display uses font-variant-numeric: tabular-nums.
 */

import type { Preset } from "../theme-resolver";

export const modernPreset: Preset = {
	name: "modern",
	tokens: {
		"--flock-primary": "#1e3a8a",
		"--flock-primary-foreground": "#ffffff",
		"--flock-accent": "#1e293b",
		"--flock-accent-foreground": "#ffffff",
		"--flock-surface": "#fafaf7",
		"--flock-surface-foreground": "#0f172a",
		"--flock-card": "#ffffff",
		"--flock-card-foreground": "#0f172a",
		"--flock-border": "rgba(15, 23, 42, 0.08)",
		"--flock-radius": "12px",
		"--flock-font-display":
			'Georgia, "Times New Roman", "Noto Serif", Cambria, serif',
		"--flock-font-body":
			'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
		"--flock-hero-gradient":
			"linear-gradient(135deg, #0f172a 0%, #1e293b 50%, #1e3a8a 100%)",
		"--flock-card-shadow":
			"0 1px 2px rgba(15, 23, 42, 0.04), 0 24px 48px -16px rgba(15, 23, 42, 0.18)",
		"--flock-currency-font-variant": "tabular-nums",
	},
};
