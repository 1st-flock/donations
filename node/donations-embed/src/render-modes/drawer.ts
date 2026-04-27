/**
 * Drawer render mode — same trigger-button approach as modal, but the
 * portal renders a right-side `<aside>` with a slide-in transition. The
 * `<flock-donate>` element passes `kind="drawer"` to the portal at open
 * time; this template only emits the trigger.
 */

import { type TemplateResult, html } from "lit";

export interface DrawerRenderProps {
	triggerLabel: string;
	onTriggerClick: () => void;
}

export function renderDrawer(props: DrawerRenderProps): TemplateResult {
	const onClick = (event: MouseEvent): void => {
		event.preventDefault();
		props.onTriggerClick();
	};

	return html`
		<div class="flock-trigger-wrap" data-render-mode="drawer">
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
