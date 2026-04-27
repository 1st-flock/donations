import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../contexts/donation-context.js";
import "./success-step.js";
import "./test-utils.js";

import type { DonationFlowState } from "../contexts/donation-context.js";
import type { FlockStepSuccess } from "./success-step.js";
import { mountStep, unmountAll } from "./test-utils.js";

async function mountSuccess(
	options?: Parameters<typeof mountStep>[1],
): Promise<Awaited<ReturnType<typeof mountStep<FlockStepSuccess>>>> {
	return mountStep<FlockStepSuccess>("flock-step-success", options);
}

function seedSuccess(s: DonationFlowState): DonationFlowState {
	return {
		...s,
		amountCents: 5000,
		frequency: "monthly",
		fundId: "general",
		donor: {
			firstName: "Ada",
			lastName: "Lovelace",
			email: "ada@example.org",
			phone: null,
			address: null,
		},
		paymentMethod: "card",
		cardToken: "tok_x_4242",
		confirmationId: "conf_abc_123",
		status: "succeeded",
	};
}

describe("<flock-step-success> — register", () => {
	it("registers as a custom element", () => {
		expect(customElements.get("flock-step-success")).toBeDefined();
	});
});

describe("<flock-step-success> — inline mode (default)", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("renders the inline thank-you card with donor name", async () => {
		const { step } = await mountSuccess({ seedState: seedSuccess });
		const card = step.shadowRoot?.querySelector(
			'[data-testid="success-inline"]',
		);
		expect(card).not.toBeNull();
		expect(card?.textContent).toContain("Thank you, Ada");
	});

	it("renders amount, fund, and payment method", async () => {
		const { step } = await mountSuccess({ seedState: seedSuccess });
		expect(
			step.shadowRoot?.querySelector('[data-testid="success-amount"]')
				?.textContent,
		).toBe("$50.00");
		expect(
			step.shadowRoot?.querySelector('[data-testid="success-fund"]')
				?.textContent,
		).toBe("general");
		expect(
			step.shadowRoot?.querySelector('[data-testid="success-method"]')
				?.textContent,
		).toContain("ending in 4242");
	});

	it("renders confirmation ID when set", async () => {
		const { step } = await mountSuccess({ seedState: seedSuccess });
		const conf = step.shadowRoot?.querySelector(
			'[data-testid="success-confirmation"]',
		);
		expect(conf?.textContent).toContain("conf_abc_123");
	});

	it("'Make another gift' resets to step 0 and clears submitting status", async () => {
		const { provider, step } = await mountSuccess({ seedState: seedSuccess });
		provider.goToStep(8);
		await step.updateComplete;
		const btn = step.shadowRoot?.querySelector(
			'[data-testid="success-another"]',
		) as HTMLButtonElement;
		btn.click();
		await step.updateComplete;
		expect(provider.state.currentStep).toBe(0);
		expect(provider.state.status).toBe("draft");
	});

	it("'Make another gift' wipes donor / amount / tokens via provider.reset()", async () => {
		const { provider, step } = await mountSuccess({ seedState: seedSuccess });
		provider.goToStep(8);
		await step.updateComplete;
		const btn = step.shadowRoot?.querySelector(
			'[data-testid="success-another"]',
		) as HTMLButtonElement;
		btn.click();
		await step.updateComplete;
		// Donor + amount + tokens + confirmationId are all wiped.
		expect(provider.state.donor.firstName).toBe("");
		expect(provider.state.amountCents).toBeNull();
		expect(provider.state.cardToken).toBeNull();
		expect(provider.state.confirmationId).toBeNull();
		// Publishable key is preserved.
		expect(provider.state.publishableKey).toMatch(/^pk_/);
	});

	it("'Make another gift' fully clears every donor-tier field (v1.1-B4)", async () => {
		// Walk through a more thorough seed so the assertion has more
		// surface area than just amount/donor/tokens.
		const { provider, step } = await mountSuccess({
			seedState: (s) => ({
				...seedSuccess(s),
				orgId: "org_test_persist",
				bankPublicToken: "bank-pub",
				bankAccountId: "acct-1",
				sessionId: "sess-uuid",
				recurringStartDate: "2026-05-01",
				recurringIntervalCount: 2,
				donor: {
					firstName: "Marie",
					lastName: "Curie",
					email: "marie@example.org",
					phone: "+1 555 555 0100",
					address: {
						line1: "123 Main",
						line2: "Apt 4",
						city: "Paris",
						state: "TX",
						postalCode: "75001",
						country: "US",
					},
				},
			}),
		});
		provider.goToStep(8);
		await step.updateComplete;
		const btn = step.shadowRoot?.querySelector(
			'[data-testid="success-another"]',
		) as HTMLButtonElement;
		btn.click();
		await step.updateComplete;
		// Identity-tier fields PRESERVED.
		expect(provider.state.publishableKey).toMatch(/^pk_/);
		expect(provider.state.orgId).toBe("org_test_persist");
		// EVERY donor-tier field wiped.
		expect(provider.state.amountCents).toBeNull();
		expect(provider.state.frequency).toBe("one-time");
		expect(provider.state.recurringStartDate).toBeNull();
		expect(provider.state.recurringIntervalCount).toBe(1);
		expect(provider.state.fundId).toBeNull();
		expect(provider.state.donor).toEqual({
			firstName: "",
			lastName: "",
			email: "",
			phone: null,
			address: null,
		});
		expect(provider.state.paymentMethod).toBeNull();
		expect(provider.state.cardToken).toBeNull();
		expect(provider.state.bankPublicToken).toBeNull();
		expect(provider.state.bankAccountId).toBeNull();
		expect(provider.state.sessionId).toBeNull();
		expect(provider.state.confirmationId).toBeNull();
		expect(provider.state.status).toBe("draft");
		expect(provider.state.failureCode).toBeNull();
		expect(provider.state.failureMessage).toBeNull();
		expect(provider.state.currentStep).toBe(0);
	});

	it("contains no vendor names in any rendered text", async () => {
		const { step } = await mountSuccess({ seedState: seedSuccess });
		const text = step.shadowRoot?.textContent ?? "";
		expect(text).not.toContain("NMI");
		expect(text).not.toContain("Plaid");
		expect(text).not.toContain("ACH");
	});

	it("dispatches flock-donation-complete with amount + confirmation in detail", async () => {
		const events: CustomEvent[] = [];
		document.addEventListener("flock-donation-complete", (e) =>
			events.push(e as CustomEvent),
		);
		await mountSuccess({ seedState: seedSuccess });
		expect(events.length).toBeGreaterThanOrEqual(1);
		const ev = events[0];
		expect(ev?.detail).toMatchObject({
			confirmationId: "conf_abc_123",
			amountCents: 5000,
			frequency: "monthly",
			fundId: "general",
		});
		document.removeEventListener("flock-donation-complete", () => undefined);
	});
});

describe("<flock-step-success> — redirect mode", () => {
	beforeEach(unmountAll);
	afterEach(() => {
		unmountAll();
		vi.useRealTimers();
	});

	it("renders the 'Redirecting…' card", async () => {
		vi.useFakeTimers();
		const { step } = await mountSuccess({
			seedState: seedSuccess,
			config: {
				successMode: "redirect",
				successUrl: "https://example.org/thanks",
			},
		});
		const card = step.shadowRoot?.querySelector(
			'[data-testid="success-redirect"]',
		);
		expect(card).not.toBeNull();
		expect(card?.textContent).toContain("Redirecting");
	});

	it("schedules location redirect with confirmation_id query", async () => {
		vi.useFakeTimers();
		const original = window.location.href;
		const setHref = vi.fn();
		Object.defineProperty(window, "location", {
			configurable: true,
			value: {
				...window.location,
				get href() {
					return original;
				},
				set href(v: string) {
					setHref(v);
				},
			},
		});
		await mountSuccess({
			seedState: seedSuccess,
			config: {
				successMode: "redirect",
				successUrl: "https://example.org/thanks",
			},
		});
		// The setTimeout fires after 100ms — fast-forward
		vi.advanceTimersByTime(150);
		expect(setHref).toHaveBeenCalledWith(
			"https://example.org/thanks?confirmation_id=conf_abc_123",
		);
	});

	it("does NOT redirect when successUrl is null", async () => {
		vi.useFakeTimers();
		const setHref = vi.fn();
		Object.defineProperty(window, "location", {
			configurable: true,
			value: { href: "", get: () => "", set: setHref },
		});
		await mountSuccess({
			seedState: seedSuccess,
			config: { successMode: "redirect", successUrl: null },
		});
		vi.advanceTimersByTime(200);
		expect(setHref).not.toHaveBeenCalled();
	});
});

describe("<flock-step-success> — callback mode", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("renders the minimal 'Thank you' card", async () => {
		const { step } = await mountSuccess({
			seedState: seedSuccess,
			config: { successMode: "callback" },
		});
		const card = step.shadowRoot?.querySelector(
			'[data-testid="success-callback"]',
		);
		expect(card).not.toBeNull();
		expect(card?.textContent).toContain("Thank you");
	});

	it("dispatches flock-donation-complete in callback mode too", async () => {
		const events: CustomEvent[] = [];
		const handler = (e: Event): void => {
			events.push(e as CustomEvent);
		};
		document.addEventListener("flock-donation-complete", handler);
		await mountSuccess({
			seedState: seedSuccess,
			config: { successMode: "callback" },
		});
		expect(events.length).toBeGreaterThanOrEqual(1);
		document.removeEventListener("flock-donation-complete", handler);
	});
});
