/**
 * Focus-trap helper tests — Plan 4 Phase H sub-task v1.1-B1.
 *
 * Verifies the trap honours the WAI-ARIA dialog pattern:
 *   - Tab from the last focusable cycles to the first
 *   - Shift+Tab from the first focusable cycles to the last
 *   - On deactivate(), focus returns to the trigger element
 *   - Tabbable enumeration crosses ShadowRoot boundaries
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	activateFocusTrap,
	collectTabbables,
	deepActiveElement,
} from "./focus-trap";

function tab(shift = false): void {
	document.dispatchEvent(
		new KeyboardEvent("keydown", {
			key: "Tab",
			shiftKey: shift,
			bubbles: true,
			cancelable: true,
		}),
	);
}

function makeButton(
	id: string,
	text: string,
	disabled = false,
): HTMLButtonElement {
	const b = document.createElement("button");
	b.id = id;
	b.textContent = text;
	if (disabled) b.disabled = true;
	return b;
}

describe("collectTabbables", () => {
	let host: HTMLElement;

	beforeEach(() => {
		host = document.createElement("div");
		document.body.appendChild(host);
	});

	afterEach(() => {
		host.remove();
	});

	it("returns buttons and links in document order", () => {
		host.appendChild(makeButton("b1", "one"));
		const a = document.createElement("a");
		a.id = "a1";
		a.href = "#x";
		a.textContent = "link";
		host.appendChild(a);
		host.appendChild(makeButton("b2", "two"));
		const tabbables = collectTabbables(host);
		expect(tabbables.map((el) => el.id)).toEqual(["b1", "a1", "b2"]);
	});

	it("skips disabled buttons", () => {
		host.appendChild(makeButton("b1", "one"));
		host.appendChild(makeButton("b2", "two", true));
		host.appendChild(makeButton("b3", "three"));
		const tabbables = collectTabbables(host);
		expect(tabbables.map((el) => el.id)).toEqual(["b1", "b3"]);
	});

	it("skips elements with tabindex=-1", () => {
		host.appendChild(makeButton("b1", "one"));
		const b2 = makeButton("b2", "two");
		b2.setAttribute("tabindex", "-1");
		host.appendChild(b2);
		host.appendChild(makeButton("b3", "three"));
		const tabbables = collectTabbables(host);
		expect(tabbables.map((el) => el.id)).toEqual(["b1", "b3"]);
	});

	it("crosses shadow root boundaries", () => {
		host.appendChild(makeButton("outer1", "outer"));
		const shadowHost = document.createElement("div");
		shadowHost.id = "shadow-host";
		host.appendChild(shadowHost);
		const sr = shadowHost.attachShadow({ mode: "open" });
		sr.appendChild(makeButton("inner1", "inner"));
		sr.appendChild(makeButton("inner2", "inner2"));
		const tabbables = collectTabbables(host);
		expect(tabbables.map((el) => el.id)).toEqual([
			"outer1",
			"inner1",
			"inner2",
		]);
	});

	it("includes inputs and textareas, excludes type=hidden", () => {
		const i1 = document.createElement("input");
		i1.id = "i1";
		i1.type = "text";
		host.appendChild(i1);
		const i2 = document.createElement("input");
		i2.id = "i2";
		i2.type = "hidden";
		host.appendChild(i2);
		const ta = document.createElement("textarea");
		ta.id = "ta1";
		host.appendChild(ta);
		const tabbables = collectTabbables(host);
		expect(tabbables.map((el) => el.id)).toEqual(["i1", "ta1"]);
	});

	it("skips elements with the inert attribute", () => {
		host.appendChild(makeButton("b1", "one"));
		const b2 = makeButton("b2", "two");
		b2.setAttribute("inert", "");
		host.appendChild(b2);
		host.appendChild(makeButton("b3", "three"));
		const tabbables = collectTabbables(host);
		expect(tabbables.map((el) => el.id)).toEqual(["b1", "b3"]);
	});
});

describe("deepActiveElement", () => {
	let host: HTMLElement;

	beforeEach(() => {
		host = document.createElement("div");
		document.body.appendChild(host);
	});

	afterEach(() => {
		host.remove();
	});

	it("returns the focused element when no shadow root is involved", () => {
		const btn = makeButton("b1", "x");
		host.appendChild(btn);
		btn.focus();
		expect(deepActiveElement()).toBe(btn);
	});

	it("returns the focused element inside a shadow root", () => {
		const shadowHost = document.createElement("div");
		shadowHost.id = "shadow-host";
		host.appendChild(shadowHost);
		const sr = shadowHost.attachShadow({ mode: "open" });
		const inner = makeButton("inner1", "inner");
		sr.appendChild(inner);
		inner.focus();
		expect(deepActiveElement()).toBe(inner);
	});
});

describe("activateFocusTrap", () => {
	let trigger: HTMLButtonElement;
	let container: HTMLElement;

	beforeEach(() => {
		trigger = makeButton("trigger", "Open");
		document.body.appendChild(trigger);
		trigger.focus();

		container = document.createElement("div");
		container.id = "trap";
		container.appendChild(makeButton("first", "first"));
		const middle = document.createElement("input");
		middle.id = "middle";
		container.appendChild(middle);
		container.appendChild(makeButton("last", "last"));
		document.body.appendChild(container);
	});

	afterEach(() => {
		trigger.remove();
		container.remove();
	});

	it("moves initial focus to the first tabbable in the container", async () => {
		const trap = activateFocusTrap(container);
		await Promise.resolve();
		const first = container.querySelector("#first") as HTMLButtonElement;
		expect(deepActiveElement()).toBe(first);
		trap.deactivate();
	});

	it("Tab from the last focusable wraps to the first", async () => {
		const trap = activateFocusTrap(container);
		await Promise.resolve();
		const first = container.querySelector("#first") as HTMLButtonElement;
		const last = container.querySelector("#last") as HTMLButtonElement;
		last.focus();
		expect(deepActiveElement()).toBe(last);
		tab(false);
		expect(deepActiveElement()).toBe(first);
		trap.deactivate();
	});

	it("Shift+Tab from the first focusable wraps to the last", async () => {
		const trap = activateFocusTrap(container);
		await Promise.resolve();
		const first = container.querySelector("#first") as HTMLButtonElement;
		const last = container.querySelector("#last") as HTMLButtonElement;
		first.focus();
		expect(deepActiveElement()).toBe(first);
		tab(true);
		expect(deepActiveElement()).toBe(last);
		trap.deactivate();
	});

	it("deactivate restores focus to the original trigger", async () => {
		const trap = activateFocusTrap(container);
		await Promise.resolve();
		// Move focus inside the trap
		(container.querySelector("#middle") as HTMLInputElement).focus();
		trap.deactivate();
		expect(deepActiveElement()).toBe(trigger);
	});

	it("deactivate does NOT restore focus when restoreFocus=false", async () => {
		(container.querySelector("#first") as HTMLButtonElement).focus();
		const trap = activateFocusTrap(container, { restoreFocus: false });
		await Promise.resolve();
		(container.querySelector("#middle") as HTMLInputElement).focus();
		const before = deepActiveElement();
		trap.deactivate();
		// Focus should NOT have moved back to the trigger.
		expect(deepActiveElement()).toBe(before);
	});

	it("deactivate restores focus to a custom returnFocusTo element", async () => {
		const customReturn = makeButton("custom-return", "");
		document.body.appendChild(customReturn);
		try {
			const trap = activateFocusTrap(container, {
				returnFocusTo: customReturn,
			});
			await Promise.resolve();
			(container.querySelector("#last") as HTMLButtonElement).focus();
			trap.deactivate();
			expect(deepActiveElement()).toBe(customReturn);
		} finally {
			customReturn.remove();
		}
	});

	it("trap survives focus moving outside (cycles back on next Tab)", async () => {
		const outsideButton = makeButton("outside", "");
		document.body.appendChild(outsideButton);
		try {
			const trap = activateFocusTrap(container);
			await Promise.resolve();
			outsideButton.focus();
			expect(deepActiveElement()).toBe(outsideButton);
			tab(false);
			// Trap intercepted: should be back on the first.
			expect(deepActiveElement()).toBe(
				container.querySelector("#first") as HTMLButtonElement,
			);
			trap.deactivate();
		} finally {
			outsideButton.remove();
		}
	});

	it("once deactivated, Tab no longer cycles", async () => {
		const trap = activateFocusTrap(container);
		await Promise.resolve();
		trap.deactivate();
		(container.querySelector("#last") as HTMLButtonElement).focus();
		tab(false);
		// After deactivation, Tab is not intercepted; the browser's default
		// behavior runs. In jsdom that doesn't move focus, so just verify
		// the trap doesn't pull focus back to first.
		expect(deepActiveElement()).not.toBe(
			container.querySelector("#first") as HTMLButtonElement,
		);
	});

	it("non-Tab keys are ignored", async () => {
		const trap = activateFocusTrap(container);
		await Promise.resolve();
		const first = container.querySelector("#first") as HTMLButtonElement;
		first.focus();
		document.dispatchEvent(
			new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
		);
		expect(deepActiveElement()).toBe(first);
		trap.deactivate();
	});

	it("with no tabbables inside, Tab is blocked entirely", async () => {
		while (container.firstChild) container.removeChild(container.firstChild);
		const note = document.createElement("div");
		note.textContent = "nothing focusable";
		container.appendChild(note);
		const trap = activateFocusTrap(container);
		await Promise.resolve();
		const event = new KeyboardEvent("keydown", {
			key: "Tab",
			bubbles: true,
			cancelable: true,
		});
		document.dispatchEvent(event);
		// The trap intercepted the event and called preventDefault; check
		// directly on the event object.
		expect(event.defaultPrevented).toBe(true);
		trap.deactivate();
	});

	it("active getter reports state correctly", async () => {
		const trap = activateFocusTrap(container);
		expect(trap.active).toBe(true);
		trap.deactivate();
		expect(trap.active).toBe(false);
	});
});
