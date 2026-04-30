import { afterEach, beforeEach, describe, expect, it } from "vitest";

import "../contexts/donation-context.js";
import "./cover-fees-step.js";
import "./test-utils.js";

import {
	type FlockStepCoverFees,
	estimateBankFeeCents,
	estimateCardFeeCents,
	estimateFeeCents,
} from "./cover-fees-step.js";
import { mountStep, unmountAll } from "./test-utils.js";

async function mountCoverFees(
	options?: Parameters<typeof mountStep>[1],
): Promise<Awaited<ReturnType<typeof mountStep<FlockStepCoverFees>>>> {
	return mountStep<FlockStepCoverFees>("flock-step-cover-fees", options);
}

const seedAmount =
	(cents: number) =>
	(s: import("../contexts/donation-context.js").DonationFlowState) => ({
		...s,
		amountCents: cents,
	});

describe("fee estimation helpers", () => {
	it("card: 2.9% + $0.30", () => {
		expect(estimateCardFeeCents(10000)).toBe(320);
		expect(estimateCardFeeCents(2500)).toBe(103);
	});

	it("bank: 0.8% capped at $5", () => {
		expect(estimateBankFeeCents(10000)).toBe(80);
		expect(estimateBankFeeCents(100000)).toBe(500); // capped
	});

	it("estimateFeeCents picks card by default", () => {
		expect(estimateFeeCents(10000, null)).toBe(320);
	});

	it("estimateFeeCents uses bank rate for ach", () => {
		expect(estimateFeeCents(10000, "ach")).toBe(80);
	});

	it("zero amount returns zero fee", () => {
		expect(estimateFeeCents(0, "card")).toBe(0);
	});
});

describe("<flock-step-cover-fees> — render", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("registers as a custom element", () => {
		expect(customElements.get("flock-step-cover-fees")).toBeDefined();
	});

	it("renders fee breakdown rows when coverFeesEnabled", async () => {
		const { step } = await mountCoverFees({ seedState: seedAmount(2500) });
		expect(
			step.shadowRoot?.querySelector('[data-testid="bd-donation"]'),
		).not.toBeNull();
		expect(
			step.shadowRoot?.querySelector('[data-testid="bd-fee"]'),
		).not.toBeNull();
		expect(
			step.shadowRoot?.querySelector('[data-testid="bd-total"]'),
		).not.toBeNull();
	});

	it("breakdown reflects the donor's amount + estimated card fee", async () => {
		const { step } = await mountCoverFees({ seedState: seedAmount(10000) });
		const donation = step.shadowRoot?.querySelector(
			'[data-testid="bd-donation"]',
		);
		const fee = step.shadowRoot?.querySelector('[data-testid="bd-fee"]');
		const total = step.shadowRoot?.querySelector('[data-testid="bd-total"]');
		expect(donation?.textContent?.trim()).toBe("$100.00");
		// 2.9% + $0.30 = $3.20
		expect(fee?.textContent?.trim()).toBe("$3.20");
		expect(total?.textContent?.trim()).toBe("$103.20");
	});
});

describe("<flock-step-cover-fees> — toggle", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("toggle defaults to ON", async () => {
		const { step } = await mountCoverFees({ seedState: seedAmount(10000) });
		const toggle = step.shadowRoot?.querySelector(
			'[data-testid="cover-fees-toggle"]',
		);
		expect(toggle?.getAttribute("aria-checked")).toBe("true");
	});

	it("clicking the toggle flips state.coverFees", async () => {
		const { provider, step } = await mountCoverFees({
			seedState: seedAmount(10000),
		});
		const toggle = step.shadowRoot?.querySelector(
			'[data-testid="cover-fees-toggle"]',
		) as HTMLElement;
		toggle.click();
		await step.updateComplete;
		expect(provider.state.coverFees).toBe(false);
		toggle.click();
		await step.updateComplete;
		expect(provider.state.coverFees).toBe(true);
	});

	it("when toggled off, fee row shows $0.00 and total = donation", async () => {
		const { provider, step } = await mountCoverFees({
			seedState: seedAmount(10000),
		});
		provider.setCoverFees(false);
		await step.updateComplete;
		const fee = step.shadowRoot?.querySelector('[data-testid="bd-fee"]');
		const total = step.shadowRoot?.querySelector('[data-testid="bd-total"]');
		expect(fee?.textContent?.trim()).toBe("$0.00");
		expect(total?.textContent?.trim()).toBe("$100.00");
	});

	it("breakdown updates live as the donor toggles", async () => {
		const { provider, step } = await mountCoverFees({
			seedState: seedAmount(5000),
		});
		const total = step.shadowRoot?.querySelector('[data-testid="bd-total"]');
		// covered: $50 + $1.75 = $51.75
		expect(total?.textContent?.trim()).toBe("$51.75");
		provider.setCoverFees(false);
		await step.updateComplete;
		expect(total?.textContent?.trim()).toBe("$50.00");
		provider.setCoverFees(true);
		await step.updateComplete;
		expect(total?.textContent?.trim()).toBe("$51.75");
	});
});

describe("<flock-step-cover-fees> — auto-skip", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("auto-skips when config.coverFeesEnabled=false", async () => {
		let skipped = false;
		document.addEventListener(
			"flock-step-next",
			() => {
				skipped = true;
			},
			{ once: true },
		);
		await mountCoverFees({ config: { coverFeesEnabled: false } });
		expect(skipped).toBe(true);
	});

	it("renders skip marker when auto-skipping", async () => {
		const { step } = await mountCoverFees({
			config: { coverFeesEnabled: false },
		});
		expect(step.shadowRoot?.querySelector('[data-skip="true"]')).not.toBeNull();
	});

	it("does NOT auto-skip when coverFeesEnabled=true (default)", async () => {
		let skipped = false;
		document.addEventListener(
			"flock-step-next",
			() => {
				skipped = true;
			},
			{ once: true },
		);
		await mountCoverFees({ seedState: seedAmount(2500) });
		expect(skipped).toBe(false);
	});
});

describe("<flock-step-cover-fees> — navigation", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("Continue fires flock-step-next", async () => {
		const { step } = await mountCoverFees({ seedState: seedAmount(2500) });
		const events: Event[] = [];
		step.addEventListener("flock-step-next", (e) => events.push(e));
		const next = step.shadowRoot?.querySelector(
			'[data-testid="cover-fees-next"]',
		) as HTMLButtonElement;
		next.click();
		expect(events).toHaveLength(1);
	});

	it("Back fires flock-step-prev", async () => {
		const { step } = await mountCoverFees({ seedState: seedAmount(2500) });
		const events: Event[] = [];
		step.addEventListener("flock-step-prev", (e) => events.push(e));
		const back = step.shadowRoot?.querySelector(
			'[data-testid="cover-fees-prev"]',
		) as HTMLButtonElement;
		back.click();
		expect(events).toHaveLength(1);
	});
});
