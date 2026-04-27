import { describe, expect, it } from "vitest";
import { FlockDonate } from "./index";

describe("@1st-flock/donations-embed scaffold", () => {
	it("registers the <flock-donate> custom element", () => {
		expect(customElements.get("flock-donate")).toBeDefined();
	});

	it("exports the FlockDonate class", () => {
		expect(FlockDonate).toBeDefined();
		expect(typeof FlockDonate).toBe("function");
	});

	it("mounts <flock-donate> without throwing", () => {
		const el = document.createElement("flock-donate");
		document.body.appendChild(el);
		expect(el).toBeInstanceOf(FlockDonate);
		el.remove();
	});
});
