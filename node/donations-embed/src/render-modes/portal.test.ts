import { beforeEach, describe, expect, it } from "vitest";
import { FlockDonatePortal } from "./portal";

async function mountPortal(
	overrides: Partial<{ open: boolean; kind: "modal" | "drawer" }> = {},
): Promise<FlockDonatePortal> {
	const portal = document.createElement(
		"flock-donate-portal",
	) as FlockDonatePortal;
	if (overrides.open) portal.open = true;
	if (overrides.kind) portal.kind = overrides.kind;
	document.body.appendChild(portal);
	await portal.updateComplete;
	return portal;
}

describe("<flock-donate-portal>", () => {
	beforeEach(() => {
		// Tear down any leftover portals from previous tests.
		for (const p of document.body.querySelectorAll("flock-donate-portal")) {
			p.remove();
		}
	});

	it("registers the custom element", () => {
		expect(customElements.get("flock-donate-portal")).toBeDefined();
	});

	it("instantiates with the FlockDonatePortal class", async () => {
		const portal = await mountPortal();
		expect(portal).toBeInstanceOf(FlockDonatePortal);
	});

	it("uses its own Shadow DOM (style isolation)", async () => {
		const portal = await mountPortal();
		expect(portal.shadowRoot).not.toBeNull();
	});

	it("defaults to closed", async () => {
		const portal = await mountPortal();
		expect(portal.open).toBe(false);
		expect(portal.hasAttribute("open")).toBe(false);
	});

	it("reflects the open property to the open attribute", async () => {
		const portal = await mountPortal();
		portal.open = true;
		await portal.updateComplete;
		expect(portal.hasAttribute("open")).toBe(true);
		portal.open = false;
		await portal.updateComplete;
		expect(portal.hasAttribute("open")).toBe(false);
	});

	it("reflects the kind property to the kind attribute", async () => {
		const portal = await mountPortal({ kind: "drawer" });
		expect(portal.getAttribute("kind")).toBe("drawer");
	});

	it("renders a backdrop and a surface", async () => {
		const portal = await mountPortal({ open: true });
		const sr = portal.shadowRoot;
		expect(sr?.querySelector(".backdrop")).not.toBeNull();
		expect(sr?.querySelector(".modal-surface")).not.toBeNull();
	});

	it("renders the drawer surface when kind=drawer", async () => {
		const portal = await mountPortal({ open: true, kind: "drawer" });
		const sr = portal.shadowRoot;
		expect(sr?.querySelector(".drawer-surface")).not.toBeNull();
		expect(sr?.querySelector(".modal-surface")).toBeNull();
	});

	it("close() flips open to false and emits portal-closed", async () => {
		const portal = await mountPortal({ open: true });
		const events: Event[] = [];
		portal.addEventListener("portal-closed", (e) => events.push(e));
		portal.close();
		expect(portal.open).toBe(false);
		expect(events).toHaveLength(1);
	});

	it("close() is a no-op when already closed", async () => {
		const portal = await mountPortal({ open: false });
		const events: Event[] = [];
		portal.addEventListener("portal-closed", (e) => events.push(e));
		portal.close();
		expect(events).toHaveLength(0);
	});

	it("Esc key closes an open portal", async () => {
		const portal = await mountPortal({ open: true });
		const events: Event[] = [];
		portal.addEventListener("portal-closed", (e) => events.push(e));
		document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		expect(portal.open).toBe(false);
		expect(events).toHaveLength(1);
	});

	it("Esc key does nothing when the portal is closed", async () => {
		const portal = await mountPortal({ open: false });
		const events: Event[] = [];
		portal.addEventListener("portal-closed", (e) => events.push(e));
		document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		expect(events).toHaveLength(0);
	});

	it("backdrop click closes the portal", async () => {
		const portal = await mountPortal({ open: true });
		const events: Event[] = [];
		portal.addEventListener("portal-closed", (e) => events.push(e));
		const backdrop = portal.shadowRoot?.querySelector(
			".backdrop",
		) as HTMLElement;
		backdrop.click();
		expect(portal.open).toBe(false);
		expect(events).toHaveLength(1);
	});

	it("clicking the surface does NOT close the portal", async () => {
		const portal = await mountPortal({ open: true });
		const events: Event[] = [];
		portal.addEventListener("portal-closed", (e) => events.push(e));
		const surface = portal.shadowRoot?.querySelector(
			".modal-surface",
		) as HTMLElement;
		surface.click();
		expect(portal.open).toBe(true);
		expect(events).toHaveLength(0);
	});

	it("the close button closes the portal", async () => {
		const portal = await mountPortal({ open: true });
		const events: Event[] = [];
		portal.addEventListener("portal-closed", (e) => events.push(e));
		const btn = portal.shadowRoot?.querySelector(
			".close-button",
		) as HTMLButtonElement;
		btn.click();
		expect(portal.open).toBe(false);
		expect(events).toHaveLength(1);
	});

	it("removes its keydown listener on disconnect", async () => {
		const portal = await mountPortal({ open: true });
		portal.remove();
		const events: Event[] = [];
		portal.addEventListener("portal-closed", (e) => events.push(e));
		document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		expect(events).toHaveLength(0);
	});

	it("can be re-opened after close", async () => {
		const portal = await mountPortal({ open: true });
		portal.close();
		expect(portal.open).toBe(false);
		portal.open = true;
		await portal.updateComplete;
		expect(portal.open).toBe(true);
		// And can be closed again.
		portal.close();
		expect(portal.open).toBe(false);
	});

	// ---- focus-trap (v1.1-B1) -------------------------------------------

	it("close() restores focus to returnFocusTo when set", async () => {
		const trigger = document.createElement("button");
		trigger.id = "ext-trigger";
		document.body.appendChild(trigger);
		try {
			trigger.focus();
			const portal = document.createElement(
				"flock-donate-portal",
			) as FlockDonatePortal;
			portal.returnFocusTo = trigger;
			portal.open = true;
			document.body.appendChild(portal);
			await portal.updateComplete;
			// Move focus into the portal surface (simulating user
			// interaction) so the restore is observable.
			const closeBtn = portal.shadowRoot?.querySelector(
				".close-button",
			) as HTMLButtonElement;
			closeBtn.focus();
			portal.close();
			await portal.updateComplete;
			expect(document.activeElement).toBe(trigger);
		} finally {
			trigger.remove();
		}
	});

	it("Esc close restores focus to returnFocusTo", async () => {
		const trigger = document.createElement("button");
		trigger.id = "ext-trigger-esc";
		document.body.appendChild(trigger);
		try {
			trigger.focus();
			const portal = document.createElement(
				"flock-donate-portal",
			) as FlockDonatePortal;
			portal.returnFocusTo = trigger;
			portal.open = true;
			document.body.appendChild(portal);
			await portal.updateComplete;
			const closeBtn = portal.shadowRoot?.querySelector(
				".close-button",
			) as HTMLButtonElement;
			closeBtn.focus();
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
			await portal.updateComplete;
			expect(document.activeElement).toBe(trigger);
		} finally {
			trigger.remove();
		}
	});

	it("backdrop click restores focus to returnFocusTo", async () => {
		const trigger = document.createElement("button");
		trigger.id = "ext-trigger-backdrop";
		document.body.appendChild(trigger);
		try {
			trigger.focus();
			const portal = document.createElement(
				"flock-donate-portal",
			) as FlockDonatePortal;
			portal.returnFocusTo = trigger;
			portal.open = true;
			document.body.appendChild(portal);
			await portal.updateComplete;
			const closeBtn = portal.shadowRoot?.querySelector(
				".close-button",
			) as HTMLButtonElement;
			closeBtn.focus();
			const backdrop = portal.shadowRoot?.querySelector(
				".backdrop",
			) as HTMLElement;
			backdrop.click();
			await portal.updateComplete;
			expect(document.activeElement).toBe(trigger);
		} finally {
			trigger.remove();
		}
	});

	it("Tab inside the surface cycles within the portal", async () => {
		const portal = await mountPortal({ open: true });
		// Project some focusable children into the portal via slot.
		const innerA = document.createElement("button");
		innerA.id = "inner-a";
		innerA.textContent = "A";
		const innerB = document.createElement("button");
		innerB.id = "inner-b";
		innerB.textContent = "B";
		portal.appendChild(innerA);
		portal.appendChild(innerB);
		await portal.updateComplete;
		// Focus the last tabbable inside the portal surface (inner-b).
		innerB.focus();
		document.dispatchEvent(
			new KeyboardEvent("keydown", {
				key: "Tab",
				bubbles: true,
				cancelable: true,
			}),
		);
		// Should have cycled to the first focusable, which is the close
		// button inside the portal's shadow root.
		const closeBtn = portal.shadowRoot?.querySelector(".close-button");
		expect(
			document.activeElement === portal || document.activeElement === closeBtn,
		).toBe(true);
	});

	it("focus-trap is torn down when the portal is removed from the DOM", async () => {
		const portal = await mountPortal({ open: true });
		portal.remove();
		await portal.updateComplete;
		// Dispatching Tab now must NOT crash — the trap's listener should
		// have been unhooked on disconnectedCallback.
		expect(() =>
			document.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Tab",
					bubbles: true,
					cancelable: true,
				}),
			),
		).not.toThrow();
	});
});

describe("render-mode templates", () => {
	it("inline template emits a section with data-render-mode=inline", async () => {
		const { renderInline } = await import("./inline");
		const { render } = await import("lit");
		const host = document.createElement("div");
		render(renderInline(), host);
		const section = host.querySelector("section.flock-inline");
		expect(section).not.toBeNull();
		expect(section?.getAttribute("data-render-mode")).toBe("inline");
		// Default content is a slot.
		expect(host.querySelector("slot")).not.toBeNull();
	});

	it("modal template emits a trigger with the configured label", async () => {
		const { renderModal } = await import("./modal");
		const { render } = await import("lit");
		const host = document.createElement("div");
		let clicks = 0;
		render(
			renderModal({
				triggerLabel: "Donate Now",
				onTriggerClick: () => {
					clicks++;
				},
			}),
			host,
		);
		const btn = host.querySelector(
			'button.flock-trigger[part="trigger"]',
		) as HTMLButtonElement;
		expect(btn).not.toBeNull();
		expect(btn.textContent?.trim()).toBe("Donate Now");
		btn.click();
		expect(clicks).toBe(1);
		expect(host.querySelector('[data-render-mode="modal"]')).not.toBeNull();
	});

	it("drawer template emits a trigger with the configured label", async () => {
		const { renderDrawer } = await import("./drawer");
		const { render } = await import("lit");
		const host = document.createElement("div");
		let clicks = 0;
		render(
			renderDrawer({
				triggerLabel: "Give",
				onTriggerClick: () => {
					clicks++;
				},
			}),
			host,
		);
		const btn = host.querySelector(
			'button.flock-trigger[part="trigger"]',
		) as HTMLButtonElement;
		expect(btn?.textContent?.trim()).toBe("Give");
		btn.click();
		expect(clicks).toBe(1);
		expect(host.querySelector('[data-render-mode="drawer"]')).not.toBeNull();
	});
});
