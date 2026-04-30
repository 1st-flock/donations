import { beforeEach, describe, expect, it } from "vitest";
import {
	type DonationFlowState,
	type FlockDonationProvider,
	MAX_STEP,
	MIN_STEP,
	clampStep,
	createDefaultState,
	deriveEnvironment,
	donationContext,
	isValidPublishableKey,
} from "./donation-context";

describe("createDefaultState", () => {
	it("matches the spec-defined default shape", () => {
		const s = createDefaultState("pk_test_abc123");
		expect(s).toEqual<DonationFlowState>({
			publishableKey: "pk_test_abc123",
			environment: "test",
			orgId: null,
			amountCents: null,
			frequency: "one-time",
			recurringStartDate: null,
			recurringIntervalCount: 1,
			fundId: null,
			coverFees: true,
			donor: {
				firstName: "",
				lastName: "",
				email: "",
				phone: null,
				address: null,
			},
			paymentMethod: null,
			cardToken: null,
			bankPublicToken: null,
			bankAccountId: null,
			sessionId: null,
			confirmationId: null,
			currentStep: 0,
			status: "draft",
			failureCode: null,
			failureMessage: null,
		});
	});

	it("derives live environment from pk_live_ keys", () => {
		expect(createDefaultState("pk_live_xyz").environment).toBe("live");
	});

	it("defaults to test environment for any non-live key", () => {
		expect(createDefaultState("pk_test_xyz").environment).toBe("test");
		expect(createDefaultState("garbage").environment).toBe("test");
	});
});

describe("deriveEnvironment", () => {
	it("returns 'live' for pk_live_ prefix", () => {
		expect(deriveEnvironment("pk_live_abc")).toBe("live");
	});
	it("returns 'test' for pk_test_ prefix", () => {
		expect(deriveEnvironment("pk_test_abc")).toBe("test");
	});
	it("defaults to 'test' for any unknown prefix", () => {
		expect(deriveEnvironment("pk_unknown_abc")).toBe("test");
		expect(deriveEnvironment("")).toBe("test");
	});
});

describe("isValidPublishableKey", () => {
	it("accepts well-formed live keys", () => {
		expect(isValidPublishableKey("pk_live_abcDEF123-_")).toBe(true);
	});
	it("accepts well-formed test keys", () => {
		expect(isValidPublishableKey("pk_test_abcDEF123-_")).toBe(true);
	});
	it("rejects garbage", () => {
		expect(isValidPublishableKey("")).toBe(false);
		expect(isValidPublishableKey("pk_live_")).toBe(false);
		expect(isValidPublishableKey("pk_garbage_xxx")).toBe(false);
		expect(isValidPublishableKey("sk_live_xxx")).toBe(false);
		expect(isValidPublishableKey("pk_live_abc!@#")).toBe(false);
	});
});

describe("clampStep", () => {
	it("clamps below 0 to MIN_STEP", () => {
		expect(clampStep(-5)).toBe(MIN_STEP);
	});
	it("clamps above 8 to MAX_STEP", () => {
		expect(clampStep(99)).toBe(MAX_STEP);
	});
	it("returns the integer in-range", () => {
		expect(clampStep(3)).toBe(3);
		expect(clampStep(0)).toBe(0);
		expect(clampStep(8)).toBe(8);
	});
	it("floors fractional values", () => {
		expect(clampStep(2.7)).toBe(2);
	});
	it("clamps NaN to MIN_STEP", () => {
		expect(clampStep(Number.NaN)).toBe(0);
	});
});

describe("donationContext", () => {
	it("is a valid Lit context object with the registered key", () => {
		// The Lit Context object holds the symbol/string used for matching.
		// We don't unwrap it here — we just confirm it's defined and not
		// some accidental `undefined` export.
		expect(donationContext).toBeDefined();
	});
});

describe("<flock-donation-provider>", () => {
	let provider: FlockDonationProvider;

	beforeEach(async () => {
		// Ensure the element class is registered.
		expect(customElements.get("flock-donation-provider")).toBeDefined();
		provider = document.createElement(
			"flock-donation-provider",
		) as FlockDonationProvider;
		provider.setAttribute("publishable-key", "pk_test_abc");
		document.body.appendChild(provider);
		await provider.updateComplete;
	});

	it("instantiates with the default state derived from the publishable key", () => {
		expect(provider.state.publishableKey).toBe("pk_test_abc");
		expect(provider.state.environment).toBe("test");
		expect(provider.state.currentStep).toBe(0);
	});

	it("emits state-changed when setAmount is called", async () => {
		const events: CustomEvent<DonationFlowState>[] = [];
		provider.addEventListener("state-changed", (e) => {
			events.push(e as CustomEvent<DonationFlowState>);
		});
		provider.setAmount(2500);
		expect(events).toHaveLength(1);
		expect(events[0]?.detail.amountCents).toBe(2500);
		expect(provider.state.amountCents).toBe(2500);
	});

	it("setFrequency mutates state immutably", () => {
		const before = provider.state;
		provider.setFrequency("monthly");
		expect(provider.state).not.toBe(before);
		expect(provider.state.frequency).toBe("monthly");
		expect(before.frequency).toBe("one-time");
	});

	it("setRecurringSchedule clamps interval to >= 1 and floors", () => {
		provider.setRecurringSchedule("2026-05-01", 0);
		expect(provider.state.recurringIntervalCount).toBe(1);
		provider.setRecurringSchedule("2026-05-01", 3.7);
		expect(provider.state.recurringIntervalCount).toBe(3);
		expect(provider.state.recurringStartDate).toBe("2026-05-01");
	});

	it("setFund updates fundId", () => {
		provider.setFund("fund_general");
		expect(provider.state.fundId).toBe("fund_general");
	});

	it("setCoverFees toggles", () => {
		provider.setCoverFees(false);
		expect(provider.state.coverFees).toBe(false);
		provider.setCoverFees(true);
		expect(provider.state.coverFees).toBe(true);
	});

	it("setDonor merges fields without erasing untouched ones", () => {
		provider.setDonor({ firstName: "Ada" });
		expect(provider.state.donor.firstName).toBe("Ada");
		expect(provider.state.donor.email).toBe("");
		provider.setDonor({ email: "ada@example.org" });
		expect(provider.state.donor.firstName).toBe("Ada");
		expect(provider.state.donor.email).toBe("ada@example.org");
	});

	it("setPaymentMethod / setCardToken / setBankToken roundtrip", () => {
		provider.setPaymentMethod("card");
		provider.setCardToken("tok_card_xyz");
		expect(provider.state.paymentMethod).toBe("card");
		expect(provider.state.cardToken).toBe("tok_card_xyz");

		provider.setPaymentMethod("ach");
		provider.setBankToken("public-tok-1", "acct-2");
		expect(provider.state.bankPublicToken).toBe("public-tok-1");
		expect(provider.state.bankAccountId).toBe("acct-2");
	});

	it("setStatus tracks failure code + message", () => {
		provider.setStatus("failed", {
			code: "card_declined",
			message: "Try again",
		});
		expect(provider.state.status).toBe("failed");
		expect(provider.state.failureCode).toBe("card_declined");
		expect(provider.state.failureMessage).toBe("Try again");
	});

	it("setOrgId / setSessionId / setConfirmationId roundtrip", () => {
		provider.setOrgId("org_123");
		provider.setSessionId("sess_abc");
		provider.setConfirmationId("conf_xyz");
		expect(provider.state.orgId).toBe("org_123");
		expect(provider.state.sessionId).toBe("sess_abc");
		expect(provider.state.confirmationId).toBe("conf_xyz");
	});

	it("nextStep / prevStep advance one step at a time", () => {
		provider.nextStep();
		expect(provider.state.currentStep).toBe(1);
		provider.nextStep();
		expect(provider.state.currentStep).toBe(2);
		provider.prevStep();
		expect(provider.state.currentStep).toBe(1);
	});

	it("goToStep clamps to 0..8 inclusive", () => {
		provider.goToStep(99);
		expect(provider.state.currentStep).toBe(8);
		provider.goToStep(-3);
		expect(provider.state.currentStep).toBe(0);
		provider.goToStep(5);
		expect(provider.state.currentStep).toBe(5);
	});

	it("goToStep skips emitting when the step is unchanged", () => {
		provider.goToStep(3);
		const events: CustomEvent[] = [];
		provider.addEventListener("state-changed", (e) =>
			events.push(e as CustomEvent),
		);
		provider.goToStep(3);
		expect(events).toHaveLength(0);
	});

	it("replaceState swaps the entire state object", () => {
		const next = createDefaultState("pk_live_xyz");
		next.amountCents = 5000;
		provider.replaceState(next);
		expect(provider.state).toBe(next);
		expect(provider.state.amountCents).toBe(5000);
		expect(provider.state.environment).toBe("live");
	});

	it("reset() wipes every donor field but preserves the publishable key", () => {
		// Walk the donor through a full flow…
		provider.setAmount(2500);
		provider.setFrequency("monthly");
		provider.setFund("fund_general");
		provider.setDonor({
			firstName: "Ada",
			lastName: "Lovelace",
			email: "ada@example.com",
		});
		provider.setPaymentMethod("card");
		provider.setCardToken("tok_abc_4242");
		provider.setSessionId("sess_xyz");
		provider.setConfirmationId("don_xyz");
		provider.setStatus("succeeded");
		provider.goToStep(8);
		// …then reset.
		provider.reset();
		// Publishable key + environment are preserved.
		expect(provider.state.publishableKey).toBe("pk_test_abc");
		expect(provider.state.environment).toBe("test");
		// Every donor-mutated field is back to default.
		expect(provider.state.amountCents).toBeNull();
		expect(provider.state.frequency).toBe("one-time");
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
		expect(provider.state.currentStep).toBe(0);
	});

	it("reset() emits a state-changed event so subscribers re-render", () => {
		provider.setAmount(2500);
		const events: CustomEvent<DonationFlowState>[] = [];
		provider.addEventListener("state-changed", (e) =>
			events.push(e as CustomEvent<DonationFlowState>),
		);
		provider.reset();
		expect(events).toHaveLength(1);
		expect(events[0]?.detail.amountCents).toBeNull();
	});

	it("reset() preserves orgId so identity-tier config survives 'Make another gift'", () => {
		// orgId comes from the /v1/embed/config response and is constant
		// across donations from the same organization. Resetting the
		// donor flow must NOT lose that id.
		provider.setOrgId("org_test_demo");
		provider.setAmount(2500);
		provider.setDonor({ firstName: "Ada" });
		provider.reset();
		expect(provider.state.orgId).toBe("org_test_demo");
		// And the donor-tier fields ARE wiped.
		expect(provider.state.amountCents).toBeNull();
		expect(provider.state.donor.firstName).toBe("");
	});

	it("host property defaults to null and accepts an HTMLElement", () => {
		expect(provider.host).toBeNull();
		const fakeHost = document.createElement("div");
		provider.host = fakeHost;
		expect(provider.host).toBe(fakeHost);
	});
});
