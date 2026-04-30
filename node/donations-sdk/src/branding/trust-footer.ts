/**
 * Trust footer rendered at the bottom of the donor flow surface.
 *
 * Per spec §6.1 the default footer reads:
 *
 *   🔒 Bank-grade encryption · PCI DSS Level 1 · [logo] Processed by 1st Flock
 *
 * Default ON. Customers can opt out for white-label deployments by
 * setting `trust-footer="false"` on `<flock-donate>` or by toggling
 * `trust_footer_visible: false` in the hub theme JSON.
 *
 * The 1st Flock mark below is the same SVG shipped from the auth-page
 * repo at `src/components/logo.tsx` — same viewBox, same paths, same
 * scaleY(-1) transform. We inline rather than import to keep the embed
 * dependency-free.
 */
import { css, html } from "lit";

/** 1st Flock brand mark (sourced from auth-page/src/components/logo.tsx). */
export const flockLogoSvg = html`
	<svg
		class="flock-logo"
		viewBox="3 6 24 20"
		fill="currentColor"
		aria-hidden="true"
	>
		<g style="transform: scaleY(-1); transform-origin: 50% 50%;">
			<path
				d="M13.5 22.4c-0.25-0.85 0.36-2.09 1.29-2.68 0.34-0.22 0.49-0.26 0.57-0.18 0.09 0.09-0.02 0.26-0.41 0.67-0.5 0.53-0.96 1.34-0.89 1.57 0.02 0.05 0.21-0.16 0.42-0.48 0.49-0.74 1.78-2.02 2.12-2.1 0.56-0.14 0.41 0.14-0.65 1.21-0.59 0.61-1.25 1.37-1.47 1.7-0.48 0.73-0.69 0.8-0.83 0.29z"
			/>
			<path
				d="M11 21.7c-0.25-0.43 0.08-1.44 0.78-2.46 0.21-0.32 0.42-0.75 0.46-0.97 0.16-0.88 1.93-2.1 3.21-2.22 0.68-0.06 1.42 0.12 1.59 0.38 0.19 0.31-0.04 0.39-0.61 0.22-0.66-0.19-1.41-0.07-2.33 0.38-0.59 0.29-1.66 1.15-1.56 1.25 0.02 0.03 0.23-0.08 0.47-0.23 1.18-0.74 2.53-1.13 3.45-0.99 0.33 0.05 0.44 0.11 0.44 0.24 0 0.15-0.11 0.19-0.63 0.24-1.29 0.12-2.95 0.93-3.89 1.91-0.37 0.37-0.98 1.3-0.98 1.49 0 0.04 0.28-0.21 0.63-0.56 1.4-1.43 3.55-2.47 5.08-2.47 0.55 0 0.69 0.13 0.43 0.41-0.18 0.2-0.18 0.22 0.02 0.57 0.53 0.91 1.92 0.96 2.49 0.08 0.17-0.25 0.16-0.27-0.18-0.73-0.19-0.27-0.54-0.88-0.77-1.38-0.73-1.52-1.53-2.17-3.7-3-1.34-0.51-2.31-1.26-2.86-2.21-0.29-0.5-0.31-1.17-0.03-1.22 0.13-0.02 0.21 0.12 0.35 0.54 0.12 0.38 0.33 0.73 0.67 1.1 0.58 0.64 1.05 0.93 2.2 1.38 1.98 0.79 2.67 1.29 3.42 2.52 0.25 0.41 0.45 0.77 0.45 0.79 0 0.19 0.54 1.15 0.77 1.36 0.38 0.36 0.94 0.69 1.16 0.69 0.1 0 0.17 0.06 0.15 0.12-0.05 0.14-0.4 0.26-0.84 0.27-0.2 0.01-0.4 0.11-0.59 0.31-0.57 0.59-1.5 0.78-2.21 0.44-0.42-0.2-0.93-0.79-1.01-1.16-0.07-0.36-0.38-0.37-1.5-0.03-1.08 0.33-2.42 1.22-3.5 2.32-0.45 0.46-0.85 0.83-0.87 0.83-0.03 0-0.1-0.09-0.16-0.21z"
			/>
			<path
				d="M19.1 18.96c-0.11-0.28 0.04-0.48 0.33-0.44 0.22 0.02 0.28 0.08 0.28 0.28 0 0.2-0.06 0.26-0.28 0.28-0.18 0.02-0.29-0.02-0.33-0.12z"
			/>
			<path
				d="M14.48 15.71c-0.89-0.46-2.63-0.53-3.95-0.15-0.78 0.22-1.2 0.24-1.2 0.04 0-0.49 2.63-1.03 3.96-0.81 1.09 0.18 2.03 0.69 1.84 1-0.09 0.15-0.24 0.13-0.65-0.08z"
			/>
			<path
				d="M11.84 14.28c-0.09-0.14 0.26-0.56 0.52-0.62 0.33-0.09 1.5 0.13 1.65 0.3 0.23 0.28 0.04 0.35-1.04 0.38-0.6 0.01-1.1-0.01-1.13-0.06z"
			/>
		</g>
	</svg>
`;

/** Trust-footer template. Rendered below the donor flow content. */
export const trustFooterTemplate = html`
	<div class="flock-trust-footer" part="trust-footer" role="contentinfo">
		<span class="flock-trust-item" aria-hidden="true">🔒</span>
		<span class="flock-trust-item">Bank-grade encryption</span>
		<span class="flock-trust-sep" aria-hidden="true">·</span>
		<span class="flock-trust-item">PCI DSS Level 1</span>
		<span class="flock-trust-sep" aria-hidden="true">·</span>
		<span class="flock-trust-brand">
			${flockLogoSvg}
			<span>Processed by <strong>1st Flock</strong></span>
		</span>
	</div>
`;

/**
 * CSS for the trust footer. Mounted in the same shadow root that
 * contains `.flock-inline`.
 */
export const trustFooterStyles = css`
	.flock-trust-footer {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		flex-wrap: wrap;
		margin-top: 16px;
		padding: 10px 12px;
		font-size: 11px;
		line-height: 1;
		color: var(--flock-trust-foreground, #6b7280);
		opacity: 0.8;
	}
	.flock-trust-item,
	.flock-trust-sep,
	.flock-trust-brand {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		white-space: nowrap;
	}
	.flock-trust-brand strong {
		font-weight: 600;
		color: var(--flock-trust-brand-foreground, #4b5563);
	}
	.flock-logo {
		width: 14px;
		height: 14px;
		color: var(--flock-trust-brand-foreground, #4b5563);
	}
`;
