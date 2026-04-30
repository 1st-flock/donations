/**
 * Inline render mode — draws the donor flow content directly inside the
 * `<flock-donate>` shadow root. No trigger button. No portal. The host
 * page sees the flow in place wherever it embedded the element.
 */

import { type TemplateResult, html } from "lit";

export interface InlineRenderProps {
	/**
	 * Slot content rendered inside the inline container. Plan 4C will fill
	 * this with the actual donor flow steps; for now the embed renders an
	 * unnamed slot so a host can pass debug content during development.
	 */
	content?: TemplateResult;
}

/**
 * Render the inline mode. The flow content is wrapped in a styled
 * `<section>` so its theme tokens flow through to the placeholder steps.
 *
 * NOTE: Plan 4C will replace the `<slot></slot>` with the real donor flow
 * step components. For Plan 4B the slot stays so render modes can be
 * verified in isolation.
 */
export function renderInline(props: InlineRenderProps = {}): TemplateResult {
	return html`
		<section
			class="flock-inline"
			part="inline-container"
			data-render-mode="inline"
		>
			${props.content ?? html`<slot></slot>`}
		</section>
	`;
}
