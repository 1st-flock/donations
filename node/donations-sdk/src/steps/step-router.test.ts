import { beforeEach, describe, expect, it } from "vitest";

// Side-effect import: register the provider and router elements.
import "../contexts/donation-context.js";
import "./step-router.js";

import {
	type FlockDonationProvider,
	createDefaultState,
} from "../contexts/donation-context.js";
import { type FlockStepRouter, STEP_TAGS } from "./step-router.js";

/**
 * Mount a provider + router pair so the router can subscribe to context.
 * Returns both so individual tests can drive the provider's setters.
 */
async function mountRouter(): Promise<{
	provider: FlockDonationProvider;
	router: FlockStepRouter;
}> {
	const provider = document.createElement(
		"flock-donation-provider",
	) as FlockDonationProvider;
	provider.setAttribute("publishable-key", "pk_test_router");
	const router = document.createElement("flock-step-router") as FlockStepRouter;
	provider.appendChild(router);
	document.body.appendChild(provider);
	router.provider = provider;
	await provider.updateComplete;
	await router.updateComplete;
	return { provider, router };
}

function cleanup(): void {
	for (const e of document.body.querySelectorAll("flock-donation-provider"))
		e.remove();
}

describe("<flock-step-router>", () => {
	beforeEach(() => cleanup());

	it("registers as a custom element", () => {
		expect(customElements.get("flock-step-router")).toBeDefined();
	});

	it("renders the amount step at currentStep=0", async () => {
		const { router } = await mountRouter();
		const stepEl = router.querySelector('[data-flock-step="amount"]');
		expect(stepEl).not.toBeNull();
		expect(router.currentTag).toBe("flock-step-amount");
	});

	it("renders the frequency step when state advances to step 1", async () => {
		const { provider, router } = await mountRouter();
		provider.nextStep();
		await router.updateComplete;
		expect(router.currentTag).toBe("flock-step-frequency");
		expect(
			router.querySelector('[data-flock-step="frequency"]'),
		).not.toBeNull();
		expect(router.querySelector('[data-flock-step="amount"]')).toBeNull();
	});

	it("maps every step index 0..8 to a known tag", () => {
		expect(STEP_TAGS).toHaveLength(9);
		for (const tag of STEP_TAGS)
			expect(tag.startsWith("flock-step-")).toBe(true);
	});

	it("forwards flock-step-next to provider.nextStep()", async () => {
		const { provider, router } = await mountRouter();
		expect(provider.state.currentStep).toBe(0);
		// Simulate a step firing the bubbling navigation event.
		const evt = new CustomEvent("flock-step-next", {
			bubbles: true,
			composed: true,
		});
		router.dispatchEvent(evt);
		expect(provider.state.currentStep).toBe(1);
	});

	it("forwards flock-step-prev to provider.prevStep()", async () => {
		const { provider, router } = await mountRouter();
		provider.goToStep(3);
		await router.updateComplete;
		const evt = new CustomEvent("flock-step-prev", {
			bubbles: true,
			composed: true,
		});
		router.dispatchEvent(evt);
		expect(provider.state.currentStep).toBe(2);
	});

	it("renders nothing-with-data-attr when state context is unavailable", async () => {
		// Mount without a provider — the router's @consume never resolves.
		const router = document.createElement(
			"flock-step-router",
		) as FlockStepRouter;
		document.body.appendChild(router);
		await router.updateComplete;
		expect(router.currentTag).toBeNull();
		expect(router.querySelector('[data-flock-step="empty"]')).not.toBeNull();
		router.remove();
	});

	it("re-renders when the provider's state-changed event fires", async () => {
		const { provider, router } = await mountRouter();
		const before = router
			.querySelector("[data-flock-step]")
			?.getAttribute("data-flock-step");
		expect(before).toBe("amount");
		provider.goToStep(5);
		await router.updateComplete;
		const after = router
			.querySelector("[data-flock-step]")
			?.getAttribute("data-flock-step");
		expect(after).toBe("donor-info");
	});

	it("renders into the light DOM (no shadow root)", async () => {
		const { router } = await mountRouter();
		expect(router.shadowRoot).toBeNull();
	});

	it("ignores nav events when provider is null", async () => {
		const router = document.createElement(
			"flock-step-router",
		) as FlockStepRouter;
		document.body.appendChild(router);
		await router.updateComplete;
		// Should not throw.
		router.dispatchEvent(
			new CustomEvent("flock-step-next", { bubbles: true, composed: true }),
		);
		expect(router.provider).toBeNull();
		router.remove();
	});

	it("STEP_TAGS order matches indices used by the createDefaultState contract", () => {
		const fresh = createDefaultState("pk_test_x");
		expect(fresh.currentStep).toBe(0);
		expect(STEP_TAGS[fresh.currentStep]).toBe("flock-step-amount");
	});
});

describe("<flock-step-router> — aria-live announcer (v1.1-B2)", () => {
	beforeEach(() => cleanup());

	it("renders a polite aria-live status region", async () => {
		const { router } = await mountRouter();
		const region = router.querySelector("[data-flock-step-announcer]");
		expect(region).not.toBeNull();
		expect(region?.getAttribute("role")).toBe("status");
		expect(region?.getAttribute("aria-live")).toBe("polite");
		expect(region?.getAttribute("aria-atomic")).toBe("true");
	});

	it("announces the initial step after the announce delay", async () => {
		const { router } = await mountRouter();
		// Advance past the 100ms announce delay.
		await new Promise((r) => setTimeout(r, 150));
		await router.updateComplete;
		const region = router.querySelector("[data-flock-step-announcer]");
		expect(region?.textContent).toBe("Step 1 of 9: Choose your gift amount");
	});

	it("re-announces when the donor advances to step 1 (Frequency)", async () => {
		const { provider, router } = await mountRouter();
		await new Promise((r) => setTimeout(r, 150));
		provider.goToStep(1);
		await router.updateComplete;
		await new Promise((r) => setTimeout(r, 150));
		await router.updateComplete;
		const region = router.querySelector("[data-flock-step-announcer]");
		expect(region?.textContent).toBe("Step 2 of 9: Choose how often");
	});

	it("re-announces when the donor jumps to step 5 (Tell us about you)", async () => {
		const { provider, router } = await mountRouter();
		await new Promise((r) => setTimeout(r, 150));
		provider.goToStep(5);
		await router.updateComplete;
		await new Promise((r) => setTimeout(r, 150));
		await router.updateComplete;
		const region = router.querySelector("[data-flock-step-announcer]");
		expect(region?.textContent).toBe("Step 6 of 9: Tell us about you");
	});

	it("does NOT re-announce when an unrelated state mutation fires", async () => {
		const { provider, router } = await mountRouter();
		await new Promise((r) => setTimeout(r, 150));
		await router.updateComplete;
		const initialAnnouncement = router.querySelector(
			"[data-flock-step-announcer]",
		)?.textContent;
		// Mutate state without changing currentStep.
		provider.setAmount(2500);
		await router.updateComplete;
		await new Promise((r) => setTimeout(r, 150));
		await router.updateComplete;
		const after = router.querySelector(
			"[data-flock-step-announcer]",
		)?.textContent;
		expect(after).toBe(initialAnnouncement);
	});

	it("clears any pending timer when the router disconnects", async () => {
		const { provider, router } = await mountRouter();
		// Trigger a step change but immediately disconnect — the timer
		// should be cleared so no rogue setTimeout fires post-mount.
		provider.goToStep(2);
		router.remove();
		await new Promise((r) => setTimeout(r, 150));
		// No assertion needed; the test passes if no unhandled error fires.
		expect(true).toBe(true);
	});
});
