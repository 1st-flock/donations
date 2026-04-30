/**
 * Modal render mode — renders a trigger button inside the
 * `<flock-donate>` shadow root. On click the controlling element opens the
 * portal (mounted into `document.body`) and slides the donor flow into a
 * centered card.
 *
 * The portal mount + open/close lifecycle is handled by the
 * `<flock-donate>` element itself; this template only emits the trigger
 * button and dispatches a `flock-trigger-click` event the parent listens
 * for.
 */

import { type TemplateResult, html } from "lit";

export interface ModalRenderProps {
	triggerLabel: string;
	onTriggerClick: () => void;
}

export function renderModal(props: ModalRenderProps): TemplateResult {
	const onClick = (event: MouseEvent): void => {
		event.preventDefault();
		props.onTriggerClick();
	};

	return html`
		<div class="flock-trigger-wrap" data-render-mode="modal">
			<button
				class="flock-trigger"
				type="button"
				part="trigger"
				@click=${onClick}
			>
				${props.triggerLabel}
			</button>
		</div>
	`;
}
