import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../contexts/donation-context.js";
import "./confirmation-step.js";
import "./test-utils.js";

import {
	ApiError,
	BackendClient,
	type ConfirmInput,
	type ConfirmResponse,
} from "../api/backend-client.js";
import type {
	DonationFlowState,
	FlockDonationProvider,
} from "../contexts/donation-context.js";
import type { FlockStepConfirmation } from "./confirmation-step.js";
import { mountStep, unmountAll } from "./test-utils.js";

async function mountConfirm(
	options?: Parameters<typeof mountStep>[1],
): Promise<Awaited<ReturnType<typeof mountStep<FlockStepConfirmation>>>> {
	return mountStep<FlockStepConfirmation>("flock-step-confirmation", options);
}

/** Seed a fully-valid state ready for submission. */
function seedComplete(s: DonationFlowState): DonationFlowState {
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
		cardToken: "tok_card_x_4242",
	};
}

describe("<flock-step-confirmation> — render", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("registers as a custom element", () => {
		expect(customElements.get("flock-step-confirmation")).toBeDefined();
	});

	it("renders all five summary rows", async () => {
		const { step } = await mountConfirm({ seedState: seedComplete });
		const ids = [
			"row-amount",
			"row-frequency",
			"row-fund",
			"row-donor",
			"row-payment",
		];
		for (const id of ids) {
			expect(
				step.shadowRoot?.querySelector(`[data-testid="${id}"]`),
			).not.toBeNull();
		}
	});

	it("amount row shows total + frequency", async () => {
		const { step } = await mountConfirm({ seedState: seedComplete });
		const row = step.shadowRoot?.querySelector('[data-testid="row-amount"]');
		// $50 + 2.9% + $0.30 = $51.75
		expect(row?.textContent).toContain("$51.75");
		expect(row?.textContent?.toLowerCase()).toContain("monthly");
	});

	it("payment method renders 'Card ending in 4242' (no NMI/Plaid mentions)", async () => {
		const { step } = await mountConfirm({ seedState: seedComplete });
		const row = step.shadowRoot?.querySelector('[data-testid="row-payment"]');
		expect(row?.textContent).toContain("ending in 4242");
		const all = step.shadowRoot?.textContent ?? "";
		expect(all).not.toContain("NMI");
		expect(all).not.toContain("Plaid");
	});

	it("payment method renders 'Bank Transfer' when method=ach (no 'ACH' string)", async () => {
		const { step } = await mountConfirm({
			seedState: (s) => ({
				...seedComplete(s),
				paymentMethod: "ach",
				cardToken: null,
				bankPublicToken: "public-tok-1",
			}),
		});
		const row = step.shadowRoot?.querySelector('[data-testid="row-payment"]');
		expect(row?.textContent).toContain("Bank Transfer");
		const all = step.shadowRoot?.textContent ?? "";
		expect(all).not.toContain("ACH");
	});
});

describe("<flock-step-confirmation> — edit links", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	const checkEdit = async (
		testid: string,
		expectedStep: number,
		provider: FlockDonationProvider,
		step: FlockStepConfirmation,
	): Promise<void> => {
		const link = step.shadowRoot?.querySelector(
			`[data-testid="${testid}"]`,
		) as HTMLButtonElement;
		expect(link).not.toBeNull();
		// Drive the edit click — must call provider.goToStep
		link.click();
		await step.updateComplete;
		expect(provider.state.currentStep).toBe(expectedStep);
	};

	it("Amount edit jumps to step 0", async () => {
		const { provider, step } = await mountConfirm({ seedState: seedComplete });
		await checkEdit("edit-amount", 0, provider, step);
	});

	it("Frequency edit jumps to step 1", async () => {
		const { provider, step } = await mountConfirm({ seedState: seedComplete });
		await checkEdit("edit-frequency", 1, provider, step);
	});

	it("Fund edit jumps to step 3", async () => {
		const { provider, step } = await mountConfirm({ seedState: seedComplete });
		await checkEdit("edit-fund", 3, provider, step);
	});

	it("Donor edit jumps to step 5", async () => {
		const { provider, step } = await mountConfirm({ seedState: seedComplete });
		await checkEdit("edit-donor", 5, provider, step);
	});

	it("Payment edit jumps to step 6", async () => {
		const { provider, step } = await mountConfirm({ seedState: seedComplete });
		await checkEdit("edit-payment", 6, provider, step);
	});
});

describe("<flock-step-confirmation> — validation + submit", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("Donate button is disabled when prior state is incomplete", async () => {
		const { step } = await mountConfirm();
		const submit = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-submit"]',
		) as HTMLButtonElement;
		expect(submit.disabled).toBe(true);
	});

	it("Donate button is enabled when state is complete", async () => {
		const { step } = await mountConfirm({ seedState: seedComplete });
		const submit = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-submit"]',
		) as HTMLButtonElement;
		expect(submit.disabled).toBe(false);
	});

	it("renders 'Donate $X.XX' label with the current total", async () => {
		const { step } = await mountConfirm({ seedState: seedComplete });
		const submit = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-submit"]',
		);
		expect(submit?.textContent).toContain("Donate $51.75");
	});

	it("clicking Donate sets status=submitting + dispatches flock-donate-submit", async () => {
		const { provider, step } = await mountConfirm({ seedState: seedComplete });
		const events: CustomEvent[] = [];
		step.addEventListener("flock-donate-submit", (e) =>
			events.push(e as CustomEvent),
		);
		const submit = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-submit"]',
		) as HTMLButtonElement;
		submit.click();
		await step.updateComplete;
		expect(events).toHaveLength(1);
		expect(provider.state.status).toBe("submitting");
		// Detail carries the snapshot
		expect(
			(events[0]?.detail as { state: DonationFlowState }).state,
		).toBeDefined();
	});

	it("Donate button shows 'Processing…' while submitting", async () => {
		const { provider, step } = await mountConfirm({ seedState: seedComplete });
		provider.setStatus("submitting");
		await step.updateComplete;
		const submit = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-submit"]',
		) as HTMLButtonElement;
		expect(submit.textContent?.trim()).toBe("Processing…");
		expect(submit.disabled).toBe(true);
	});

	it("invalid state shows the inline warning", async () => {
		const { step } = await mountConfirm();
		const warn = step.shadowRoot?.querySelector(
			'[data-testid="invalid-warning"]',
		);
		expect(warn).not.toBeNull();
	});

	it("clicking Donate with invalid state does NOT dispatch", async () => {
		const { step } = await mountConfirm();
		const events: Event[] = [];
		step.addEventListener("flock-donate-submit", (e) => events.push(e));
		const submit = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-submit"]',
		) as HTMLButtonElement;
		submit.disabled = false;
		submit.click();
		expect(events).toHaveLength(0);
	});
});

describe("<flock-step-confirmation> — navigation", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("Back fires flock-step-prev", async () => {
		const { step } = await mountConfirm({ seedState: seedComplete });
		const events: Event[] = [];
		step.addEventListener("flock-step-prev", (e) => events.push(e));
		const back = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-prev"]',
		) as HTMLButtonElement;
		back.click();
		expect(events).toHaveLength(1);
	});
});

describe("<flock-step-confirmation> — backend client integration", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	function seedWithSession(s: DonationFlowState): DonationFlowState {
		return { ...seedComplete(s), sessionId: "sess-uuid-1" };
	}

	function makeFakeClient(): {
		client: BackendClient;
		confirmCalls: Array<{ sessionId: string; input: ConfirmInput }>;
		setConfirmResponse: (r: ConfirmResponse) => void;
		setConfirmError: (e: ApiError) => void;
	} {
		const calls: Array<{ sessionId: string; input: ConfirmInput }> = [];
		let response: ConfirmResponse | null = null;
		let error: ApiError | null = null;
		const client = new BackendClient({ publishableKey: "pk_test_x" });
		client.confirmSession = vi
			.fn()
			.mockImplementation(async (sessionId: string, input: ConfirmInput) => {
				calls.push({ sessionId, input });
				if (error) throw error;
				return response as ConfirmResponse;
			});
		return {
			client,
			confirmCalls: calls,
			setConfirmResponse: (r): void => {
				response = r;
			},
			setConfirmError: (e): void => {
				error = e;
			},
		};
	}

	it("calls client.confirmSession with the session id and translated payload", async () => {
		const { provider, step } = await mountConfirm({
			seedState: seedWithSession,
		});
		const fake = makeFakeClient();
		fake.setConfirmResponse({
			confirmation_id: "don_xyz",
			donation_id: "uuid-2",
			base_amount_cents: 5000,
			fee_cents: 175,
			amount_charged_cents: 5175,
			payment_method: { type: "card", last4: "4242", brand: "visa" },
		});
		step.client = fake.client;
		await step.updateComplete;
		const submit = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-submit"]',
		) as HTMLButtonElement;
		submit.click();
		// Wait two microtasks for the async submit to settle.
		await Promise.resolve();
		await Promise.resolve();
		await step.updateComplete;
		expect(fake.confirmCalls).toHaveLength(1);
		expect(fake.confirmCalls[0]?.sessionId).toBe("sess-uuid-1");
		expect(fake.confirmCalls[0]?.input.frequency).toBe("monthly");
		expect(fake.confirmCalls[0]?.input.payment.type).toBe("card");
		// On success, status flips and confirmation id is recorded.
		expect(provider.state.status).toBe("succeeded");
		expect(provider.state.confirmationId).toBe("don_xyz");
		expect(provider.state.currentStep).toBe(8);
	});

	it("translates ApiError → setStatus('failed') with code + message", async () => {
		const { provider, step } = await mountConfirm({
			seedState: seedWithSession,
		});
		const fake = makeFakeClient();
		fake.setConfirmError(
			new ApiError({
				status: 402,
				code: "card_declined",
				userMessage: "Your card was declined. Please try another.",
				retryable: true,
			}),
		);
		step.client = fake.client;
		await step.updateComplete;
		const submit = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-submit"]',
		) as HTMLButtonElement;
		submit.click();
		await Promise.resolve();
		await Promise.resolve();
		await step.updateComplete;
		expect(provider.state.status).toBe("failed");
		expect(provider.state.failureCode).toBe("card_declined");
		expect(provider.state.failureMessage).toContain("declined");
	});

	it("does NOT call the client when sessionId is null", async () => {
		const { step } = await mountConfirm({ seedState: seedComplete });
		const fake = makeFakeClient();
		step.client = fake.client;
		await step.updateComplete;
		const submit = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-submit"]',
		) as HTMLButtonElement;
		submit.click();
		await Promise.resolve();
		expect(fake.confirmCalls).toHaveLength(0);
	});

	it("includes recurring_schedule when frequency != one_time", async () => {
		const { step } = await mountConfirm({
			seedState: (s) => ({
				...seedWithSession(s),
				frequency: "monthly",
				recurringStartDate: "2026-05-15",
				recurringIntervalCount: 1,
			}),
		});
		const fake = makeFakeClient();
		fake.setConfirmResponse({
			confirmation_id: "don_x",
			donation_id: "uuid",
			base_amount_cents: 5000,
			fee_cents: 0,
			amount_charged_cents: 5000,
			payment_method: { type: "card", last4: "4242", brand: "visa" },
		});
		step.client = fake.client;
		await step.updateComplete;
		const submit = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-submit"]',
		) as HTMLButtonElement;
		submit.click();
		await Promise.resolve();
		await Promise.resolve();
		expect(fake.confirmCalls[0]?.input.recurring_schedule).toEqual({
			interval: "monthly",
			interval_count: 1,
			start_date: "2026-05-15",
		});
	});

	it("omits recurring_schedule for one-time gifts", async () => {
		const { step } = await mountConfirm({
			seedState: (s) => ({
				...seedWithSession(s),
				frequency: "one-time",
			}),
		});
		const fake = makeFakeClient();
		fake.setConfirmResponse({
			confirmation_id: "don_x",
			donation_id: "uuid",
			base_amount_cents: 5000,
			fee_cents: 0,
			amount_charged_cents: 5000,
			payment_method: { type: "card", last4: "4242", brand: "visa" },
		});
		step.client = fake.client;
		await step.updateComplete;
		const submit = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-submit"]',
		) as HTMLButtonElement;
		submit.click();
		await Promise.resolve();
		await Promise.resolve();
		expect(fake.confirmCalls[0]?.input.frequency).toBe("one_time");
		expect(fake.confirmCalls[0]?.input.recurring_schedule).toBeUndefined();
	});

	it("biweekly maps to interval=weekly with interval_count=2", async () => {
		const { step } = await mountConfirm({
			seedState: (s) => ({
				...seedWithSession(s),
				frequency: "biweekly",
				recurringStartDate: "2026-05-15",
				recurringIntervalCount: 2,
			}),
		});
		const fake = makeFakeClient();
		fake.setConfirmResponse({
			confirmation_id: "don_x",
			donation_id: "uuid",
			base_amount_cents: 5000,
			fee_cents: 0,
			amount_charged_cents: 5000,
			payment_method: { type: "card", last4: "4242", brand: "visa" },
		});
		step.client = fake.client;
		await step.updateComplete;
		const submit = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-submit"]',
		) as HTMLButtonElement;
		submit.click();
		await Promise.resolve();
		await Promise.resolve();
		expect(fake.confirmCalls[0]?.input.recurring_schedule?.interval).toBe(
			"weekly",
		);
		expect(fake.confirmCalls[0]?.input.recurring_schedule?.interval_count).toBe(
			2,
		);
	});

	// ---- v1.1-B3 error banner tests --------------------------------------

	it("does NOT render the error banner when status=draft", async () => {
		const { step } = await mountConfirm({ seedState: seedComplete });
		const banner = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-error-banner"]',
		);
		expect(banner).toBeNull();
	});

	it("renders the error banner when status=failed", async () => {
		const { provider, step } = await mountConfirm({
			seedState: seedComplete,
		});
		provider.setStatus("failed", {
			code: "card_declined",
			message: "Your card was declined. Try another card or use bank transfer.",
		});
		await step.updateComplete;
		const banner = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-error-banner"]',
		);
		expect(banner).not.toBeNull();
		expect(banner?.getAttribute("role")).toBe("alert");
	});

	it("renders the donor-friendly title and message", async () => {
		const { provider, step } = await mountConfirm({
			seedState: seedComplete,
		});
		provider.setStatus("failed", {
			code: "card_declined",
			message: "Your card was declined. Try another card or use bank transfer.",
		});
		await step.updateComplete;
		const title = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-error-title"]',
		);
		const message = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-error-message"]',
		);
		expect(title?.textContent).toBe("Card declined");
		expect(message?.textContent).toContain("declined");
	});

	it("falls back to a generic title when failureCode is null", async () => {
		const { provider, step } = await mountConfirm({
			seedState: seedComplete,
		});
		// Set failed without code/message via the public API.
		provider.setStatus("failed");
		await step.updateComplete;
		const title = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-error-title"]',
		);
		const message = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-error-message"]',
		);
		expect(title?.textContent).toBe("Something went wrong");
		expect(message?.textContent).toContain("try again");
	});

	it("retry button resets status to draft + re-fires submit", async () => {
		const { provider, step } = await mountConfirm({
			seedState: seedComplete,
		});
		const events: Event[] = [];
		step.addEventListener("flock-donate-submit", (e) => events.push(e));
		provider.setStatus("failed", {
			code: "card_declined",
			message: "Your card was declined.",
		});
		await step.updateComplete;
		const retry = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-error-retry"]',
		) as HTMLButtonElement;
		retry.click();
		await step.updateComplete;
		// After retry, status flips to submitting (the submit fires).
		expect(provider.state.status).toBe("submitting");
		expect(events).toHaveLength(1);
	});

	it("switch-method button clears failure + jumps to PaymentStep", async () => {
		const { provider, step } = await mountConfirm({
			seedState: seedComplete,
		});
		provider.setStatus("failed", {
			code: "card_declined",
			message: "Your card was declined.",
		});
		await step.updateComplete;
		const switchBtn = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-error-switch-method"]',
		) as HTMLButtonElement;
		switchBtn.click();
		await step.updateComplete;
		expect(provider.state.status).toBe("draft");
		expect(provider.state.currentStep).toBe(6);
	});

	it("hides the switch-method button when donor is already on ACH", async () => {
		const { provider, step } = await mountConfirm({
			seedState: (s) => ({
				...seedComplete(s),
				paymentMethod: "ach",
				cardToken: null,
				bankPublicToken: "pub-tok-x",
				bankAccountId: "acct-y",
			}),
		});
		provider.setStatus("failed", {
			code: "card_declined",
			message: "Bank transfer failed.",
		});
		await step.updateComplete;
		const switchBtn = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-error-switch-method"]',
		);
		expect(switchBtn).toBeNull();
		// Retry button is still present.
		const retry = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-error-retry"]',
		);
		expect(retry).not.toBeNull();
	});

	it("error message is vendor-neutral (no third-party brand names)", async () => {
		const { provider, step } = await mountConfirm({
			seedState: seedComplete,
		});
		provider.setStatus("failed", {
			code: "service_unavailable",
			message: "Donations are temporarily unavailable. Please try again later.",
		});
		await step.updateComplete;
		const banner = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-error-banner"]',
		);
		const text = banner?.textContent?.toLowerCase() ?? "";
		expect(text).not.toMatch(
			/stripe|braintree|adyen|square|paypal|plaid|finch|nmi/,
		);
	});

	it("uses ach payload when paymentMethod=ach", async () => {
		const { step } = await mountConfirm({
			seedState: (s) => ({
				...seedWithSession(s),
				paymentMethod: "ach",
				cardToken: null,
				bankPublicToken: "pub-tok-x",
				bankAccountId: "acct-y",
			}),
		});
		const fake = makeFakeClient();
		fake.setConfirmResponse({
			confirmation_id: "don_x",
			donation_id: "uuid",
			base_amount_cents: 5000,
			fee_cents: 0,
			amount_charged_cents: 5000,
			payment_method: { type: "ach", last4: "6789" },
		});
		step.client = fake.client;
		await step.updateComplete;
		const submit = step.shadowRoot?.querySelector(
			'[data-testid="confirmation-submit"]',
		) as HTMLButtonElement;
		submit.click();
		await Promise.resolve();
		await Promise.resolve();
		const payment = fake.confirmCalls[0]?.input.payment;
		expect(payment?.type).toBe("ach");
		if (payment?.type === "ach") {
			expect(payment.bank_public_token).toBe("pub-tok-x");
			expect(payment.bank_account_id).toBe("acct-y");
		}
	});
});
