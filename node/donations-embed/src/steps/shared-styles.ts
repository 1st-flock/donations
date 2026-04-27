/**
 * Shared CSS used by every step component. Centralised here so we don't
 * ship the same ~2KB of declarations in 9 different bundles. Each step
 * composes its own static styles with `[sharedStepStyles, css\`step-only\`]`.
 *
 * Only put truly-shared rules here; step-specific layout stays in the step
 * file so the design intent is co-located with its template.
 */

import { css } from "lit";

export const sharedStepStyles = css`
	:host {
		display: block;
		font-family: var(--flock-font-body, system-ui, -apple-system, sans-serif);
		color: var(--flock-surface-foreground, #0f172a);
	}

	.heading {
		font-size: 18px;
		font-weight: 600;
		margin: 0 0 16px;
	}

	.actions {
		display: flex;
		justify-content: space-between;
		gap: 8px;
	}

	.button {
		min-height: 44px;
		padding: 0 24px;
		border-radius: var(--flock-radius, 12px);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.button-secondary {
		background: transparent;
		color: var(--flock-surface-foreground, #0f172a);
		border: 1px solid var(--flock-border, #e4e4e0);
	}

	.button-primary {
		background: var(--flock-primary, #1e3a8a);
		color: var(--flock-primary-foreground, #ffffff);
		border: none;
	}

	.button-primary[disabled] {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.input {
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--flock-border, #e4e4e0);
		border-radius: var(--flock-radius, 12px);
		background: var(--flock-surface, #fafaf7);
		color: inherit;
		font: inherit;
	}

	.error {
		font-size: 13px;
		color: var(--flock-danger, #b91c1c);
		min-height: 18px;
	}

	/*
	 * Inline error banner used by the ConfirmationStep when a server-side
	 * confirm fails. Lives ABOVE the Donate button so it's the first thing
	 * the donor sees on retry. Uses role="alert" so screen readers
	 * announce the failure immediately.
	 */
	.flock-error-banner {
		padding: 16px;
		background: rgba(185, 28, 28, 0.08);
		color: var(--flock-danger, #b91c1c);
		border: 1px solid rgba(185, 28, 28, 0.4);
		border-radius: var(--flock-radius, 12px);
		margin-bottom: 16px;
	}

	.flock-error-banner strong {
		display: block;
		font-size: 14px;
		margin-bottom: 4px;
	}

	.flock-error-banner p {
		margin: 0 0 12px;
		font-size: 13px;
	}

	.flock-error-banner-actions {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}

	.flock-error-banner-action {
		min-height: 36px;
		padding: 0 16px;
		border-radius: var(--flock-radius, 12px);
		font: inherit;
		font-weight: 500;
		font-size: 13px;
		cursor: pointer;
		border: 1px solid var(--flock-danger, #b91c1c);
		background: transparent;
		color: var(--flock-danger, #b91c1c);
	}

	.flock-error-banner-action--primary {
		background: var(--flock-danger, #b91c1c);
		color: #ffffff;
	}
`;
