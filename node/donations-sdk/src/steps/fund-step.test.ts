import { afterEach, beforeEach, describe, expect, it } from "vitest";

import "../contexts/donation-context.js";
import "./fund-step.js";
import "./test-utils.js";

import type { FlockFund } from "../contexts/config-context.js";
import type { FlockStepFund } from "./fund-step.js";
import { mountStep, unmountAll } from "./test-utils.js";

const SAMPLE_FUNDS: FlockFund[] = [
	{ id: "general", name: "General Fund", description: "Where most needed" },
	{ id: "building", name: "Building Fund" },
	{ id: "missions", name: "Missions" },
];

const SIX_FUNDS: FlockFund[] = [
	{ id: "general", name: "General Fund" },
	{ id: "building", name: "Building Fund" },
	{ id: "missions", name: "Missions" },
	{ id: "youth", name: "Youth Ministry" },
	{ id: "music", name: "Music & Worship" },
	{ id: "outreach", name: "Local Outreach" },
];

async function mountFund(
	options?: Parameters<typeof mountStep>[1],
): Promise<Awaited<ReturnType<typeof mountStep<FlockStepFund>>>> {
	return mountStep<FlockStepFund>("flock-step-fund", options);
}

describe("<flock-step-fund> — render", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("registers as a custom element", () => {
		expect(customElements.get("flock-step-fund")).toBeDefined();
	});

	it("renders one row per fund (3 sample funds)", async () => {
		const { step } = await mountFund({ config: { funds: SAMPLE_FUNDS } });
		const items = step.shadowRoot?.querySelectorAll(".fund-item[data-fund-id]");
		expect(items?.length).toBe(3);
	});

	it("does NOT render the search box when funds.length <= 5", async () => {
		const { step } = await mountFund({ config: { funds: SAMPLE_FUNDS } });
		const search = step.shadowRoot?.querySelector(
			'[data-testid="fund-search"]',
		);
		expect(search).toBeNull();
	});

	it("renders the search box when funds.length > 5", async () => {
		const { step } = await mountFund({ config: { funds: SIX_FUNDS } });
		const search = step.shadowRoot?.querySelector(
			'[data-testid="fund-search"]',
		);
		expect(search).not.toBeNull();
	});

	it("renders fund description when present", async () => {
		const { step } = await mountFund({ config: { funds: SAMPLE_FUNDS } });
		const desc = step.shadowRoot?.querySelector(".fund-description");
		expect(desc?.textContent).toContain("Where most needed");
	});
});

describe("<flock-step-fund> — auto-skip + hide", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("auto-skips when funds is null (host did not opt in)", async () => {
		let skipped = false;
		document.addEventListener(
			"flock-step-next",
			() => {
				skipped = true;
			},
			{ once: true },
		);
		await mountFund({ config: { funds: null } });
		expect(skipped).toBe(true);
	});

	it('auto-skips when funds is an empty array (funds="" attribute)', async () => {
		let skipped = false;
		document.addEventListener(
			"flock-step-next",
			() => {
				skipped = true;
			},
			{ once: true },
		);
		await mountFund({ config: { funds: [] } });
		expect(skipped).toBe(true);
	});

	it("renders skip marker when auto-skipping", async () => {
		const { step } = await mountFund({ config: { funds: null } });
		expect(step.shadowRoot?.querySelector('[data-skip="true"]')).not.toBeNull();
	});
});

describe("<flock-step-fund> — selection", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("hydrates state.fundId from defaultFundId when not already set", async () => {
		const { provider, step } = await mountFund({
			config: { funds: SAMPLE_FUNDS, defaultFundId: "missions" },
		});
		await Promise.resolve();
		await step.updateComplete;
		expect(provider.state.fundId).toBe("missions");
	});

	it("does NOT hydrate when defaultFundId is not in the funds list", async () => {
		const { provider, step } = await mountFund({
			config: { funds: SAMPLE_FUNDS, defaultFundId: "nonexistent" },
		});
		await Promise.resolve();
		await step.updateComplete;
		expect(provider.state.fundId).toBeNull();
	});

	it("clicking a row sets state.fundId", async () => {
		const { provider, step } = await mountFund({
			config: { funds: SAMPLE_FUNDS },
		});
		const item = step.shadowRoot?.querySelector(
			'[data-fund-id="building"]',
		) as HTMLElement;
		item.click();
		await step.updateComplete;
		expect(provider.state.fundId).toBe("building");
		const updated = step.shadowRoot?.querySelector('[data-fund-id="building"]');
		expect(updated?.getAttribute("data-selected")).toBe("true");
		expect(updated?.getAttribute("aria-checked")).toBe("true");
	});

	it("Continue is disabled until a fund is selected", async () => {
		const { step } = await mountFund({ config: { funds: SAMPLE_FUNDS } });
		const next = step.shadowRoot?.querySelector(
			'[data-testid="fund-next"]',
		) as HTMLButtonElement;
		expect(next.disabled).toBe(true);
	});

	it("space key on a row selects it (keyboard nav)", async () => {
		const { provider, step } = await mountFund({
			config: { funds: SAMPLE_FUNDS },
		});
		const item = step.shadowRoot?.querySelector(
			'[data-fund-id="missions"]',
		) as HTMLElement;
		item.dispatchEvent(
			new KeyboardEvent("keydown", {
				key: " ",
				bubbles: true,
				cancelable: true,
			}),
		);
		await step.updateComplete;
		expect(provider.state.fundId).toBe("missions");
	});
});

describe("<flock-step-fund> — search filtering", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("filters by name (case-insensitive)", async () => {
		const { step } = await mountFund({ config: { funds: SIX_FUNDS } });
		const search = step.shadowRoot?.querySelector(
			'[data-testid="fund-search"]',
		) as HTMLInputElement;
		search.value = "MUSIC";
		search.dispatchEvent(new Event("input"));
		await step.updateComplete;
		const items = step.shadowRoot?.querySelectorAll(".fund-item[data-fund-id]");
		expect(items?.length).toBe(1);
		expect(items?.[0]?.getAttribute("data-fund-id")).toBe("music");
	});

	it("renders 'no funds match' message when query has no matches", async () => {
		const { step } = await mountFund({ config: { funds: SIX_FUNDS } });
		const search = step.shadowRoot?.querySelector(
			'[data-testid="fund-search"]',
		) as HTMLInputElement;
		search.value = "zzz";
		search.dispatchEvent(new Event("input"));
		await step.updateComplete;
		const empty = step.shadowRoot?.querySelector('[data-testid="fund-empty"]');
		expect(empty).not.toBeNull();
		expect(empty?.textContent).toContain("No funds match");
	});
});

describe("<flock-step-fund> — navigation", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("Continue fires flock-step-next when a fund is selected", async () => {
		const { provider, step } = await mountFund({
			config: { funds: SAMPLE_FUNDS },
		});
		provider.setFund("general");
		await step.updateComplete;
		const events: Event[] = [];
		step.addEventListener("flock-step-next", (e) => events.push(e));
		const next = step.shadowRoot?.querySelector(
			'[data-testid="fund-next"]',
		) as HTMLButtonElement;
		next.click();
		expect(events).toHaveLength(1);
	});

	it("Back fires flock-step-prev", async () => {
		const { step } = await mountFund({ config: { funds: SAMPLE_FUNDS } });
		const events: Event[] = [];
		step.addEventListener("flock-step-prev", (e) => events.push(e));
		const back = step.shadowRoot?.querySelector(
			'[data-testid="fund-prev"]',
		) as HTMLButtonElement;
		back.click();
		expect(events).toHaveLength(1);
	});
});
