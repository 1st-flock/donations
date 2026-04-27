import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Side-effect: register provider, test-host, step.
import "../contexts/donation-context.js";
import "./amount-step.js";
import "./test-utils.js";

import {
	type FlockStepAmount,
	centsToDollarString,
	dollarsToCents,
	formatCentsCurrency,
} from "./amount-step.js";
import { mountStep, unmountAll } from "./test-utils.js";

async function mountAmount(
	options?: Parameters<typeof mountStep>[1],
): Promise<Awaited<ReturnType<typeof mountStep<FlockStepAmount>>>> {
	return mountStep<FlockStepAmount>("flock-step-amount", options);
}

describe("dollarsToCents / centsToDollarString helpers", () => {
	it("dollarsToCents rounds to integer cents", () => {
		expect(dollarsToCents(10)).toBe(1000);
		expect(dollarsToCents(10.5)).toBe(1050);
		expect(dollarsToCents(10.999)).toBe(1100);
	});

	it("dollarsToCents returns NaN for non-finite input", () => {
		expect(dollarsToCents(Number.NaN)).toBeNaN();
		expect(dollarsToCents(Number.POSITIVE_INFINITY)).toBeNaN();
	});

	it("centsToDollarString renders no fractional digits for whole-dollar pills", () => {
		expect(centsToDollarString(1000)).toBe("10");
		expect(centsToDollarString(50000)).toBe("500");
	});

	it("formatCentsCurrency renders USD with cents", () => {
		expect(formatCentsCurrency(2500)).toBe("$25.00");
		expect(formatCentsCurrency(0)).toBe("$0.00");
	});
});

describe("<flock-step-amount> — render", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("registers as a custom element", () => {
		expect(customElements.get("flock-step-amount")).toBeDefined();
	});

	it("renders 4 default suggested-amount pills", async () => {
		const { step } = await mountAmount();
		const pills = step.shadowRoot?.querySelectorAll("button.pill");
		expect(pills?.length).toBe(4);
		const labels = Array.from(pills ?? []).map((p) => p.textContent?.trim());
		expect(labels).toEqual(["$10", "$25", "$100", "$500"]);
	});

	it("renders configured pills when overridden via config", async () => {
		const { step } = await mountAmount({
			config: { suggestedAmountsCents: [500, 5000] },
		});
		const pills = step.shadowRoot?.querySelectorAll("button.pill");
		expect(pills?.length).toBe(2);
		expect(pills?.[0]?.textContent?.trim()).toBe("$5");
		expect(pills?.[1]?.textContent?.trim()).toBe("$50");
	});

	it("renders a custom amount input with min/max bound to config", async () => {
		const { step } = await mountAmount({
			config: { minAmountCents: 500, maxAmountCents: 100000 },
		});
		const input = step.shadowRoot?.querySelector(
			'input[type="number"]',
		) as HTMLInputElement;
		expect(input).not.toBeNull();
		expect(input.min).toBe("5");
		expect(input.max).toBe("1000");
	});

	it("renders the running 'Your gift' summary in tabular nums", async () => {
		const { FlockStepAmount } = await import("./amount-step.js");
		const { step } = await mountAmount();
		const summary = step.shadowRoot?.querySelector(".summary .amount");
		expect(summary?.textContent?.trim()).toBe("$0.00");
		const styleText = FlockStepAmount.styles?.toString() ?? "";
		expect(styleText).toContain("tabular-nums");
	});

	it("renders the Continue button disabled by default (no amount)", async () => {
		const { step } = await mountAmount();
		const btn = step.shadowRoot?.querySelector(
			'[data-testid="amount-continue"]',
		) as HTMLButtonElement;
		expect(btn).not.toBeNull();
		expect(btn.disabled).toBe(true);
	});
});

describe("<flock-step-amount> — pill clicks", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("clicking a pill sets amount AND fires flock-step-next", async () => {
		const { provider, step } = await mountAmount();
		const events: Event[] = [];
		step.addEventListener("flock-step-next", (e) => events.push(e));
		const pill = step.shadowRoot?.querySelector(
			'button.pill[data-cents="2500"]',
		) as HTMLButtonElement;
		pill.click();
		await step.updateComplete;
		expect(provider.state.amountCents).toBe(2500);
		expect(events).toHaveLength(1);
	});

	it("the selected pill gets data-selected=true after state update", async () => {
		const { provider, step } = await mountAmount();
		provider.setAmount(10000);
		await step.updateComplete;
		const selected = step.shadowRoot?.querySelector(
			'button.pill[data-selected="true"]',
		);
		expect(selected?.getAttribute("data-cents")).toBe("10000");
	});
});

describe("<flock-step-amount> — custom input", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("typing in the custom input sets amount but does NOT advance", async () => {
		const { provider, step } = await mountAmount();
		const events: Event[] = [];
		step.addEventListener("flock-step-next", (e) => events.push(e));
		const input = step.shadowRoot?.querySelector(
			'input[type="number"]',
		) as HTMLInputElement;
		input.value = "37";
		input.dispatchEvent(new Event("input"));
		await step.updateComplete;
		expect(provider.state.amountCents).toBe(3700);
		expect(events).toHaveLength(0);
	});

	it("clicking Continue with valid custom input fires flock-step-next", async () => {
		const { provider, step } = await mountAmount();
		const events: Event[] = [];
		step.addEventListener("flock-step-next", (e) => events.push(e));
		const input = step.shadowRoot?.querySelector(
			'input[type="number"]',
		) as HTMLInputElement;
		input.value = "12";
		input.dispatchEvent(new Event("input"));
		await step.updateComplete;
		expect(provider.state.amountCents).toBe(1200);
		const btn = step.shadowRoot?.querySelector(
			'[data-testid="amount-continue"]',
		) as HTMLButtonElement;
		expect(btn.disabled).toBe(false);
		btn.click();
		expect(events).toHaveLength(1);
	});

	it("clearing the custom input resets amountCents to null + disables continue", async () => {
		const { provider, step } = await mountAmount();
		const input = step.shadowRoot?.querySelector(
			'input[type="number"]',
		) as HTMLInputElement;
		input.value = "20";
		input.dispatchEvent(new Event("input"));
		await step.updateComplete;
		expect(provider.state.amountCents).toBe(2000);
		input.value = "";
		input.dispatchEvent(new Event("input"));
		await step.updateComplete;
		expect(provider.state.amountCents).toBeNull();
		const btn = step.shadowRoot?.querySelector(
			'[data-testid="amount-continue"]',
		) as HTMLButtonElement;
		expect(btn.disabled).toBe(true);
	});
});

describe("<flock-step-amount> — validation", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("rejects amount=0 with a 'must be greater than zero' error", async () => {
		const { provider, step } = await mountAmount();
		provider.setAmount(0);
		await step.updateComplete;
		const err = step.shadowRoot?.querySelector('[data-testid="amount-error"]');
		expect(err?.textContent).toContain("greater than zero");
	});

	it("rejects negative amount", async () => {
		const { provider, step } = await mountAmount();
		provider.setAmount(-100);
		await step.updateComplete;
		const err = step.shadowRoot?.querySelector('[data-testid="amount-error"]');
		expect(err?.textContent).toContain("greater than zero");
		const btn = step.shadowRoot?.querySelector(
			'[data-testid="amount-continue"]',
		) as HTMLButtonElement;
		expect(btn.disabled).toBe(true);
	});

	it("rejects below minAmountCents with a clear message", async () => {
		const { provider, step } = await mountAmount({
			config: { minAmountCents: 500 },
		});
		provider.setAmount(100);
		await step.updateComplete;
		const err = step.shadowRoot?.querySelector('[data-testid="amount-error"]');
		expect(err?.textContent).toContain("Minimum donation is $5.00");
	});

	it("rejects above maxAmountCents with a clear message", async () => {
		const { provider, step } = await mountAmount({
			config: { maxAmountCents: 50000 },
		});
		provider.setAmount(100000);
		await step.updateComplete;
		const err = step.shadowRoot?.querySelector('[data-testid="amount-error"]');
		expect(err?.textContent).toContain("Maximum donation is $500.00");
	});

	it("rejects NaN amount with the 'valid amount' error", async () => {
		const { provider, step } = await mountAmount();
		provider.setAmount(Number.NaN);
		await step.updateComplete;
		const err = step.shadowRoot?.querySelector('[data-testid="amount-error"]');
		expect(err?.textContent).toContain("valid amount");
		const btn = step.shadowRoot?.querySelector(
			'[data-testid="amount-continue"]',
		) as HTMLButtonElement;
		expect(btn.disabled).toBe(true);
	});

	it("accepts an amount equal to minAmountCents (boundary)", async () => {
		const { provider, step } = await mountAmount({
			config: { minAmountCents: 500 },
		});
		provider.setAmount(500);
		await step.updateComplete;
		const btn = step.shadowRoot?.querySelector(
			'[data-testid="amount-continue"]',
		) as HTMLButtonElement;
		expect(btn.disabled).toBe(false);
	});

	it("accepts an amount equal to maxAmountCents (boundary)", async () => {
		const { provider, step } = await mountAmount({
			config: { maxAmountCents: 100000 },
		});
		provider.setAmount(100000);
		await step.updateComplete;
		const btn = step.shadowRoot?.querySelector(
			'[data-testid="amount-continue"]',
		) as HTMLButtonElement;
		expect(btn.disabled).toBe(false);
	});

	it("clicking Continue when invalid does NOT fire flock-step-next", async () => {
		const { step } = await mountAmount();
		const events: Event[] = [];
		step.addEventListener("flock-step-next", (e) => events.push(e));
		const btn = step.shadowRoot?.querySelector(
			'[data-testid="amount-continue"]',
		) as HTMLButtonElement;
		// Force-enable for the test (bypass disabled attribute):
		btn.disabled = false;
		btn.click();
		expect(events).toHaveLength(0);
	});
});
