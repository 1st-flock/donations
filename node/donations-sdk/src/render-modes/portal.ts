/**
 * `<flock-donate-portal>` — auxiliary custom element used by the modal and
 * drawer render modes. The portal element is appended to the host page's
 * `<body>` (NOT the `<flock-donate>` shadow root) because some host pages
 * apply CSS containment / `overflow:hidden` / `transform` to ancestor
 * elements that would clip a `position: fixed` overlay rendered inside
 * Shadow DOM. Appending to body is the standard portal pattern that
 * sidesteps every known clipping case.
 *
 * The portal still uses its own Shadow DOM internally so its styles cannot
 * leak into the host page (and vice versa).
 *
 * Usage (managed by `<flock-donate>`):
 *
 *   const portal = document.createElement('flock-donate-portal');
 *   portal.kind = 'drawer';
 *   portal.open = true;
 *   portal.appendChild(template);
 *   document.body.appendChild(portal);
 *
 * Close affordances: Esc, backdrop click, calling `portal.open = false`,
 * or calling `portal.close()`. Each fires a `portal-closed` event so the
 * controlling `<flock-donate>` can synchronise its open state.
 */

import { LitElement, css, html } from "lit";
import { customElement, property } from "lit/decorators.js";

import { type FocusTrap, activateFocusTrap } from "./focus-trap.js";

export type PortalKind = "modal" | "drawer";

@customElement("flock-donate-portal")
export class FlockDonatePortal extends LitElement {
	@property({ type: Boolean, reflect: true })
	open = false;

	@property({ reflect: true })
	kind: PortalKind = "modal";

	@property({ attribute: "aria-label" })
	ariaLabelText = "Donation flow";

	static override styles = css`
		:host {
			display: contents;
		}

		/*
		 * Backdrop covers the full viewport. Pointer-events are enabled only
		 * when the portal is open so a closed (but mounted) portal does not
		 * intercept clicks on the host page.
		 */
		.backdrop {
			position: fixed;
			inset: 0;
			background: rgba(15, 23, 42, 0.55);
			z-index: 2147483646;
			pointer-events: none;
			opacity: 0;
			transition: opacity 180ms ease-out;
		}

		:host([open]) .backdrop {
			pointer-events: auto;
			opacity: 1;
		}

		.modal-surface,
		.drawer-surface {
			position: fixed;
			z-index: 2147483647;
			background: var(--flock-card, #ffffff);
			color: var(--flock-card-foreground, #0f172a);
			box-shadow: var(
				--flock-card-shadow,
				0 24px 48px -16px rgba(15, 23, 42, 0.32)
			);
			border-radius: var(--flock-radius, 12px);
			pointer-events: auto;
			transition: transform 220ms cubic-bezier(0.32, 0.72, 0, 1),
				opacity 180ms ease-out;
		}

		/* Modal: centered card, fades + scales in. */
		.modal-surface {
			top: 50%;
			left: 50%;
			width: min(540px, calc(100vw - 32px));
			max-height: calc(100vh - 64px);
			overflow: auto;
			transform: translate(-50%, -50%) scale(0.96);
			opacity: 0;
		}

		:host([open][kind="modal"]) .modal-surface {
			transform: translate(-50%, -50%) scale(1);
			opacity: 1;
		}

		/* Drawer: right-side panel, slides in from the right. */
		.drawer-surface {
			top: 0;
			right: 0;
			height: 100vh;
			width: min(440px, 100vw);
			border-radius: 0;
			transform: translateX(100%);
		}

		:host([open][kind="drawer"]) .drawer-surface {
			transform: translateX(0);
		}

		/* Hide both surfaces when closed (keeps DOM stable, avoids flash). */
		:host(:not([open])) .modal-surface,
		:host(:not([open])) .drawer-surface {
			pointer-events: none;
		}

		.close-button {
			position: absolute;
			top: 12px;
			right: 12px;
			width: 32px;
			height: 32px;
			border: none;
			border-radius: 6px;
			background: transparent;
			color: inherit;
			cursor: pointer;
			font-size: 18px;
			line-height: 1;
			display: inline-flex;
			align-items: center;
			justify-content: center;
		}

		.close-button:hover,
		.close-button:focus-visible {
			background: rgba(15, 23, 42, 0.06);
			outline: none;
		}

		.body {
			padding: 32px 24px 24px;
		}
	`;

	/**
	 * Active focus-trap handle while the portal is open. Created in
	 * `updated()` when `open` flips true; deactivated when `open` flips
	 * false (which also restores focus to the element that opened the
	 * portal — usually the trigger button in `<flock-donate>`'s shadow
	 * root).
	 */
	private _focusTrap: FocusTrap | null = null;

	/**
	 * Element to restore focus to when the portal closes. Captured at
	 * activate time. Setting this externally (before the trap activates)
	 * lets the controlling element (`<flock-donate>`) explicitly hand the
	 * trigger reference rather than relying on `document.activeElement`
	 * (which may be wrong if the trigger lives inside a shadow root).
	 */
	@property({ attribute: false })
	returnFocusTo: HTMLElement | null = null;

	private _onKeydown = (event: KeyboardEvent): void => {
		if (event.key === "Escape" && this.open) {
			event.stopPropagation();
			this.close();
		}
	};

	override connectedCallback(): void {
		super.connectedCallback();
		document.addEventListener("keydown", this._onKeydown);
	}

	override disconnectedCallback(): void {
		document.removeEventListener("keydown", this._onKeydown);
		this._teardownFocusTrap();
		super.disconnectedCallback();
	}

	override updated(changed: Map<string, unknown>): void {
		super.updated(changed);
		if (changed.has("open")) {
			if (this.open) {
				this._setupFocusTrap();
			} else {
				this._teardownFocusTrap();
			}
		}
	}

	private _setupFocusTrap(): void {
		// Tear down any existing trap (idempotent — covers the case of
		// re-opening without closing in between).
		this._teardownFocusTrap();
		// Trap inside the surface (the dialog div). Trapping on the host
		// itself would also include the slot's projected light DOM, which
		// is exactly what we want — the surface contains the slot.
		const surface = this.shadowRoot?.querySelector<HTMLElement>(
			".modal-surface, .drawer-surface",
		);
		if (!surface) return;
		this._focusTrap = activateFocusTrap(surface, {
			returnFocusTo: this.returnFocusTo,
		});
	}

	private _teardownFocusTrap(): void {
		this._focusTrap?.deactivate();
		this._focusTrap = null;
	}

	close(): void {
		if (!this.open) return;
		this.open = false;
		// `updated()` will tear down the focus trap when it observes the
		// open=false transition; that path also restores focus to the
		// trigger via the trap's deactivate() handler.
		this.dispatchEvent(
			new CustomEvent("portal-closed", { bubbles: true, composed: true }),
		);
	}

	private _onBackdropClick = (event: MouseEvent): void => {
		event.stopPropagation();
		this.close();
	};

	private _onSurfaceClick = (event: MouseEvent): void => {
		// Stop bubbling so a click inside the surface doesn't reach the
		// backdrop and trigger close.
		event.stopPropagation();
	};

	override render() {
		return html`
			<div class="backdrop" @click=${this._onBackdropClick} part="backdrop"></div>
			<div
				class=${this.kind === "drawer" ? "drawer-surface" : "modal-surface"}
				role="dialog"
				aria-modal="true"
				aria-label=${this.ariaLabelText}
				part="surface"
				@click=${this._onSurfaceClick}
			>
				<button
					class="close-button"
					type="button"
					aria-label="Close"
					@click=${() => this.close()}
				>
					&times;
				</button>
				<div class="body" part="body">
					<slot></slot>
				</div>
			</div>
		`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-donate-portal": FlockDonatePortal;
	}
}
