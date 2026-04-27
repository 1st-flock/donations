import { afterEach, beforeEach, describe, expect, it } from "vitest";

import "../contexts/donation-context.js";
import "./frequency-step.js";
import "./test-utils.js";

import type { FlockStepFrequency } from "./frequency-step.js";
import { mountStep, unmountAll } from "./test-utils.js";

async function mountFreq(
	options?: Parameters<typeof mountStep>[1],
): Promise<Awaited<ReturnType<typeof mountStep<FlockStepFrequency>>>> {
	return mountStep<FlockStepFrequency>("flock-step-frequency", options);
}

describe("<flock-step-frequency> — render & state", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("registers as a custom element", () => {
		expect(customElements.get("flock-step-frequency")).toBeDefined();
	});

	it("renders one segment per enabled frequency", async () => {
		const { step } = await mountFreq({
			config: { frequencies: ["one-time", "monthly", "annual"] },
		});
		const segs = step.shadowRoot?.querySelectorAll("button.segment");
		expect(segs?.length).toBe(3);
		const labels = Array.from(segs ?? []).map((s) => s.textContent?.trim());
		expect(labels).toEqual(["One time", "Monthly", "Annually"]);
	});

	it("pre-selects the current frequency from state", async () => {
		const { provider, step } = await mountFreq({
			config: { frequencies: ["one-time", "monthly", "annual"] },
		});
		provider.setFrequency("monthly");
		await step.updateComplete;
		const selected = step.shadowRoot?.querySelector(
			'button.segment[aria-pressed="true"]',
		);
		expect(selected?.getAttribute("data-frequency")).toBe("monthly");
	});

	it("clicking a segment updates state.frequency", async () => {
		const { provider, step } = await mountFreq({
			config: { frequencies: ["one-time", "weekly", "monthly"] },
		});
		const weekly = step.shadowRoot?.querySelector(
			'button.segment[data-frequency="weekly"]',
		) as HTMLButtonElement;
		weekly.click();
		await step.updateComplete;
		expect(provider.state.frequency).toBe("weekly");
	});
});

describe("<flock-step-frequency> — auto-skip", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("auto-skips forward when only one-time is enabled", async () => {
		// Pre-listen on document to catch composed bubble.
		let skipped = false;
		const handler = (): void => {
			skipped = true;
		};
		document.addEventListener("flock-step-next", handler);
		await mountFreq({ config: { frequencies: ["one-time"] } });
		// firstUpdated fires synchronously after first render.
		expect(skipped).toBe(true);
		document.removeEventListener("flock-step-next", handler);
	});

	it("auto-skips when no frequencies are enabled at all", async () => {
		let skipped = false;
		document.addEventListener(
			"flock-step-next",
			() => {
				skipped = true;
			},
			{ once: true },
		);
		await mountFreq({ config: { frequencies: [] } });
		expect(skipped).toBe(true);
	});

	it("does NOT auto-skip when 2+ frequencies are enabled", async () => {
		let skipped = false;
		document.addEventListener(
			"flock-step-next",
			() => {
				skipped = true;
			},
			{ once: true },
		);
		await mountFreq({
			config: { frequencies: ["one-time", "monthly"] },
		});
		expect(skipped).toBe(false);
	});

	it("renders an empty marker (data-skip) when auto-skipping", async () => {
		const { step } = await mountFreq({ config: { frequencies: ["one-time"] } });
		const marker = step.shadowRoot?.querySelector('[data-skip="true"]');
		expect(marker).not.toBeNull();
	});
});

describe("<flock-step-frequency> — defaultFrequency hydration", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("hydrates state.frequency from config.defaultFrequency on first render", async () => {
		const { provider, step } = await mountFreq({
			config: {
				frequencies: ["one-time", "monthly", "annual"],
				defaultFrequency: "monthly",
			},
		});
		// hydration is deferred to a microtask
		await Promise.resolve();
		await step.updateComplete;
		expect(provider.state.frequency).toBe("monthly");
	});

	it("does NOT hydrate when state.frequency was already donor-modified", async () => {
		const { provider, step } = await mountFreq({
			config: {
				frequencies: ["one-time", "monthly", "annual"],
				defaultFrequency: "monthly",
			},
		});
		// donor changes selection — overwrites the deferred hydrate
		await Promise.resolve();
		provider.setFrequency("annual");
		await step.updateComplete;
		expect(provider.state.frequency).toBe("annual");
	});

	it("does NOT hydrate to a frequency that's not in the enabled list", async () => {
		const { provider, step } = await mountFreq({
			config: {
				frequencies: ["one-time", "annual"],
				defaultFrequency: "monthly",
			},
		});
		await Promise.resolve();
		await step.updateComplete;
		// monthly isn't enabled — leave state at one-time
		expect(provider.state.frequency).toBe("one-time");
	});
});

describe("<flock-step-frequency> — navigation", () => {
	beforeEach(unmountAll);
	afterEach(unmountAll);

	it("Continue fires flock-step-next", async () => {
		const { step } = await mountFreq({
			config: { frequencies: ["one-time", "monthly"] },
		});
		const events: Event[] = [];
		step.addEventListener("flock-step-next", (e) => events.push(e));
		const btn = step.shadowRoot?.querySelector(
			'[data-testid="frequency-next"]',
		) as HTMLButtonElement;
		btn.click();
		expect(events).toHaveLength(1);
	});

	it("Back fires flock-step-prev", async () => {
		const { step } = await mountFreq({
			config: { frequencies: ["one-time", "monthly"] },
		});
		const events: Event[] = [];
		step.addEventListener("flock-step-prev", (e) => events.push(e));
		const btn = step.shadowRoot?.querySelector(
			'[data-testid="frequency-prev"]',
		) as HTMLButtonElement;
		btn.click();
		expect(events).toHaveLength(1);
	});
});
