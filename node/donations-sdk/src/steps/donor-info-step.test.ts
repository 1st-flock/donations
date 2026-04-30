import { afterEach, beforeEach, describe, expect, it } from "vitest";

import "../contexts/donation-context.js";
import "./donor-info-step.js";
import "./test-utils.js";

import type { FlockStepDonorInfo } from "./donor-info-step.js";
import { isValidEmail } from "./donor-info-step.js";
import { mountStep, unmountAll } from "./test-utils.js";

async function mountDonor(
	options?: Parameters<typeof mountStep>[1],
): Promise<Awaited<ReturnType<typeof mountStep<FlockStepDonorInfo>>>> {
	return mountStep<FlockStepDonorInfo>("flock-step-donor-info", options);
}

async function fill(
	step: FlockStepDonorInfo,
	field: string,
	value: string,
): Promise<void> {
	const input = step.shadowRoot?.querySelector(
		`[data-testid="${field}"]`,
	) as HTMLInputElement;
	input.value = value;
	input.dispatchEvent(new Event("input"));
	await step.updateComplete;
}

describe("isValidEmail", () => {
	it("accepts standard well-formed emails", () => {
		expect(isValidEmail("ada@example.org")).toBe(true);
		expect(isValidEmail("a.b+c@x-y.co")).toBe(true);
	});

	it("rejects empty + whitespace-only", () => {
		expect(isValidEmail("")).toBe(false);
		expect(isValidEmail("   ")).toBe(false);
	});

	it("rejects malformed addresses", () => {
		expect(isValidEmail("foo")).toBe(false);
		expect(isValidEmail("foo@")).toBe(false);
		expect(isValidEmail("foo@bar")).toBe(false); // no TLD
		expect(isValidEmail("foo@.com")).toBe(false);
		expect(isValidEmail("foo@@bar.com")).toBe(false);
		expect(isValidEmail("foo bar@x.com")).toBe(false);
	});
});

describe("<flock-step-donor-info> — render", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("registers as a custom element", () => {
		expect(customElements.get("flock-step-donor-info")).toBeDefined();
	});

	it("renders required name + email + optional phone fields", async () => {
		const { step } = await mountDonor();
		expect(
			step.shadowRoot?.querySelector('[data-testid="donor-first"]'),
		).not.toBeNull();
		expect(
			step.shadowRoot?.querySelector('[data-testid="donor-last"]'),
		).not.toBeNull();
		expect(
			step.shadowRoot?.querySelector('[data-testid="donor-email"]'),
		).not.toBeNull();
		expect(
			step.shadowRoot?.querySelector('[data-testid="donor-phone"]'),
		).not.toBeNull();
	});

	it("address section is collapsed by default", async () => {
		const { step } = await mountDonor();
		expect(
			step.shadowRoot?.querySelector('[data-testid="donor-address-section"]'),
		).toBeNull();
		const toggle = step.shadowRoot?.querySelector(
			'[data-testid="donor-address-toggle"]',
		);
		expect(toggle?.getAttribute("aria-expanded")).toBe("false");
	});

	it("address section toggle opens it on click", async () => {
		const { step } = await mountDonor();
		const toggle = step.shadowRoot?.querySelector(
			'[data-testid="donor-address-toggle"]',
		) as HTMLButtonElement;
		toggle.click();
		await step.updateComplete;
		expect(
			step.shadowRoot?.querySelector('[data-testid="donor-address-section"]'),
		).not.toBeNull();
	});
});

describe("<flock-step-donor-info> — state binding", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("typing in first/last/email pushes to provider state", async () => {
		const { provider, step } = await mountDonor();
		await fill(step, "donor-first", "Ada");
		await fill(step, "donor-last", "Lovelace");
		await fill(step, "donor-email", "ada@example.org");
		expect(provider.state.donor).toMatchObject({
			firstName: "Ada",
			lastName: "Lovelace",
			email: "ada@example.org",
		});
	});

	it("phone field round-trips empty → null", async () => {
		const { provider, step } = await mountDonor();
		await fill(step, "donor-phone", "555-1212");
		expect(provider.state.donor.phone).toBe("555-1212");
		await fill(step, "donor-phone", "");
		expect(provider.state.donor.phone).toBeNull();
	});

	it("address-section: typing line1 pushes to provider state.donor.address", async () => {
		const { provider, step } = await mountDonor();
		const toggle = step.shadowRoot?.querySelector(
			'[data-testid="donor-address-toggle"]',
		) as HTMLButtonElement;
		toggle.click();
		await step.updateComplete;
		await fill(step, "addr-line1", "123 Main St");
		expect(provider.state.donor.address?.line1).toBe("123 Main St");
	});

	it("collapsing address-section clears the address from state", async () => {
		const { provider, step } = await mountDonor();
		const toggle = step.shadowRoot?.querySelector(
			'[data-testid="donor-address-toggle"]',
		) as HTMLButtonElement;
		toggle.click();
		await step.updateComplete;
		await fill(step, "addr-line1", "123 Main St");
		expect(provider.state.donor.address?.line1).toBe("123 Main St");
		toggle.click();
		await step.updateComplete;
		expect(provider.state.donor.address).toBeNull();
	});
});

describe("<flock-step-donor-info> — validation", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("Continue is disabled when required fields are empty", async () => {
		const { step } = await mountDonor();
		const next = step.shadowRoot?.querySelector(
			'[data-testid="donor-next"]',
		) as HTMLButtonElement;
		expect(next.disabled).toBe(true);
	});

	it("Continue stays disabled until all 3 required fields are valid", async () => {
		const { step } = await mountDonor();
		const next = step.shadowRoot?.querySelector(
			'[data-testid="donor-next"]',
		) as HTMLButtonElement;
		await fill(step, "donor-first", "Ada");
		expect(next.disabled).toBe(true);
		await fill(step, "donor-last", "Lovelace");
		expect(next.disabled).toBe(true);
		await fill(step, "donor-email", "not-an-email");
		expect(next.disabled).toBe(true);
		await fill(step, "donor-email", "ada@example.org");
		expect(next.disabled).toBe(false);
	});

	it("renders 'Enter a valid email' error for malformed addresses", async () => {
		const { step } = await mountDonor();
		await fill(step, "donor-email", "broken@");
		const err = step.shadowRoot?.querySelector(
			'[data-testid="donor-email-error"]',
		);
		expect(err?.textContent).toContain("Enter a valid email");
	});

	it("does NOT render email error for empty input (only on bad input)", async () => {
		const { step } = await mountDonor();
		const err = step.shadowRoot?.querySelector(
			'[data-testid="donor-email-error"]',
		);
		expect(err?.textContent?.trim()).toBe("");
	});

	it("rejects whitespace-only first name", async () => {
		const { step } = await mountDonor();
		await fill(step, "donor-first", "   ");
		await fill(step, "donor-last", "Lovelace");
		await fill(step, "donor-email", "ada@example.org");
		const next = step.shadowRoot?.querySelector(
			'[data-testid="donor-next"]',
		) as HTMLButtonElement;
		expect(next.disabled).toBe(true);
	});
});

describe("<flock-step-donor-info> — navigation", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("Continue fires flock-step-next when valid", async () => {
		const { step } = await mountDonor();
		await fill(step, "donor-first", "Ada");
		await fill(step, "donor-last", "Lovelace");
		await fill(step, "donor-email", "ada@example.org");
		const events: Event[] = [];
		step.addEventListener("flock-step-next", (e) => events.push(e));
		const next = step.shadowRoot?.querySelector(
			'[data-testid="donor-next"]',
		) as HTMLButtonElement;
		next.click();
		expect(events).toHaveLength(1);
	});

	it("Back fires flock-step-prev", async () => {
		const { step } = await mountDonor();
		const events: Event[] = [];
		step.addEventListener("flock-step-prev", (e) => events.push(e));
		const back = step.shadowRoot?.querySelector(
			'[data-testid="donor-prev"]',
		) as HTMLButtonElement;
		back.click();
		expect(events).toHaveLength(1);
	});
});
