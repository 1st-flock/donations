import { afterEach, beforeEach, describe, expect, it } from "vitest";

import "../contexts/donation-context.js";
import "./recurring-schedule-step.js";
import "./test-utils.js";

import type { FlockStepRecurringSchedule } from "./recurring-schedule-step.js";
import { todayIso } from "./recurring-schedule-step.js";
import { mountStep, unmountAll } from "./test-utils.js";

async function mountSchedule(
	options?: Parameters<typeof mountStep>[1],
): Promise<Awaited<ReturnType<typeof mountStep<FlockStepRecurringSchedule>>>> {
	return mountStep<FlockStepRecurringSchedule>(
		"flock-step-recurring-schedule",
		options,
	);
}

const seedMonthly = (
	s: import("../contexts/donation-context.js").DonationFlowState,
) => ({
	...s,
	frequency: "monthly" as const,
});

describe("todayIso", () => {
	it("returns YYYY-MM-DD format", () => {
		const iso = todayIso();
		expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	});
});

describe("<flock-step-recurring-schedule> — render", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("registers as a custom element", () => {
		expect(customElements.get("flock-step-recurring-schedule")).toBeDefined();
	});

	it("renders inputs and live preview when frequency is monthly", async () => {
		const { step } = await mountSchedule({ seedState: seedMonthly });
		const date = step.shadowRoot?.querySelector(
			'[data-testid="schedule-date"]',
		);
		expect(date).not.toBeNull();
		const interval = step.shadowRoot?.querySelector(
			'[data-testid="schedule-interval"]',
		);
		expect(interval).not.toBeNull();
		const preview = step.shadowRoot?.querySelector(
			'[data-testid="schedule-preview"]',
		);
		expect(preview?.textContent).toContain("month");
	});

	it("interval=2 renders 'every 2 weeks' preview when frequency is weekly", async () => {
		const { step } = await mountSchedule({
			seedState: (s) => ({ ...s, frequency: "weekly" }),
		});
		const intervalInput = step.shadowRoot?.querySelector(
			'[data-testid="schedule-interval"]',
		) as HTMLInputElement;
		intervalInput.value = "2";
		intervalInput.dispatchEvent(new Event("input"));
		await step.updateComplete;
		const preview = step.shadowRoot?.querySelector(
			'[data-testid="schedule-preview"]',
		);
		expect(preview?.textContent).toContain("every 2 weeks");
	});

	it("biweekly preview pluralizes correctly", async () => {
		const { step } = await mountSchedule({
			seedState: (s) => ({ ...s, frequency: "biweekly" }),
		});
		const intervalInput = step.shadowRoot?.querySelector(
			'[data-testid="schedule-interval"]',
		) as HTMLInputElement;
		intervalInput.value = "3";
		intervalInput.dispatchEvent(new Event("input"));
		await step.updateComplete;
		const preview = step.shadowRoot?.querySelector(
			'[data-testid="schedule-preview"]',
		);
		expect(preview?.textContent).toContain("every 3 two-week period");
	});

	it("hydrates date input default to today and pushes to provider state", async () => {
		const { provider, step } = await mountSchedule({
			seedState: seedMonthly,
		});
		// Wait for queueMicrotask hydration.
		await Promise.resolve();
		await step.updateComplete;
		expect(provider.state.recurringStartDate).toBe(todayIso());
		expect(provider.state.recurringIntervalCount).toBe(1);
	});
});

describe("<flock-step-recurring-schedule> — auto-skip", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("auto-skips when frequency is one-time (default)", async () => {
		let skipped = false;
		document.addEventListener(
			"flock-step-next",
			() => {
				skipped = true;
			},
			{ once: true },
		);
		await mountSchedule();
		expect(skipped).toBe(true);
	});

	it("auto-skips when config.recurringEnabled=false even with monthly frequency", async () => {
		let skipped = false;
		document.addEventListener(
			"flock-step-next",
			() => {
				skipped = true;
			},
			{ once: true },
		);
		await mountSchedule({
			config: { recurringEnabled: false },
			seedState: seedMonthly,
		});
		expect(skipped).toBe(true);
	});

	it("renders skip marker when auto-skipping", async () => {
		const { step } = await mountSchedule();
		const marker = step.shadowRoot?.querySelector('[data-skip="true"]');
		expect(marker).not.toBeNull();
	});

	it("does NOT auto-skip when frequency is recurring AND recurringEnabled is true", async () => {
		let skipped = false;
		document.addEventListener(
			"flock-step-next",
			() => {
				skipped = true;
			},
			{ once: true },
		);
		const { step } = await mountSchedule({ seedState: seedMonthly });
		expect(skipped).toBe(false);
		const marker = step.shadowRoot?.querySelector('[data-skip="true"]');
		expect(marker).toBeNull();
	});
});

describe("<flock-step-recurring-schedule> — validation", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("rejects past start dates with an inline error", async () => {
		const { step } = await mountSchedule({ seedState: seedMonthly });
		const date = step.shadowRoot?.querySelector(
			'[data-testid="schedule-date"]',
		) as HTMLInputElement;
		date.value = "2020-01-01";
		date.dispatchEvent(new Event("input"));
		await step.updateComplete;
		const err = step.shadowRoot?.querySelector(
			'[data-testid="schedule-error"]',
		);
		expect(err?.textContent).toContain("past");
		const next = step.shadowRoot?.querySelector(
			'[data-testid="schedule-next"]',
		) as HTMLButtonElement;
		expect(next.disabled).toBe(true);
	});

	it("clears the error when the donor picks today's date", async () => {
		const { step } = await mountSchedule({ seedState: seedMonthly });
		const date = step.shadowRoot?.querySelector(
			'[data-testid="schedule-date"]',
		) as HTMLInputElement;
		date.value = "2020-01-01";
		date.dispatchEvent(new Event("input"));
		await step.updateComplete;
		date.value = todayIso();
		date.dispatchEvent(new Event("input"));
		await step.updateComplete;
		const err = step.shadowRoot?.querySelector(
			'[data-testid="schedule-error"]',
		);
		expect(err?.textContent?.trim()).toBe("");
	});

	it("interval below 1 is clamped to 1", async () => {
		const { provider, step } = await mountSchedule({ seedState: seedMonthly });
		const interval = step.shadowRoot?.querySelector(
			'[data-testid="schedule-interval"]',
		) as HTMLInputElement;
		interval.value = "0";
		interval.dispatchEvent(new Event("input"));
		await step.updateComplete;
		expect(provider.state.recurringIntervalCount).toBe(1);
	});

	it("interval input updates provider.state immediately", async () => {
		const { provider, step } = await mountSchedule({ seedState: seedMonthly });
		const interval = step.shadowRoot?.querySelector(
			'[data-testid="schedule-interval"]',
		) as HTMLInputElement;
		interval.value = "5";
		interval.dispatchEvent(new Event("input"));
		await step.updateComplete;
		expect(provider.state.recurringIntervalCount).toBe(5);
	});
});

describe("<flock-step-recurring-schedule> — navigation", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("Continue fires flock-step-next when valid", async () => {
		const { step } = await mountSchedule({ seedState: seedMonthly });
		const events: Event[] = [];
		step.addEventListener("flock-step-next", (e) => events.push(e));
		const next = step.shadowRoot?.querySelector(
			'[data-testid="schedule-next"]',
		) as HTMLButtonElement;
		next.click();
		expect(events).toHaveLength(1);
	});

	it("Back fires flock-step-prev", async () => {
		const { step } = await mountSchedule({ seedState: seedMonthly });
		const events: Event[] = [];
		step.addEventListener("flock-step-prev", (e) => events.push(e));
		const back = step.shadowRoot?.querySelector(
			'[data-testid="schedule-prev"]',
		) as HTMLButtonElement;
		back.click();
		expect(events).toHaveLength(1);
	});
});
