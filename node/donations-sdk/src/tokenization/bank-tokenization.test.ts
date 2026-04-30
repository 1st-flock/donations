import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BANK_LINK_SCRIPT_URL } from "../constants.js";
import { loadBankTokenization } from "./bank-tokenization.js";

interface FakeBankHandlerOptions {
	autoSuccess?: { publicToken: string; accountId: string } | null;
	autoExit?: { code: string | null; message: string | null } | null;
}

interface FakeBankHandler {
	open: () => void;
	exit: () => void;
	destroy: () => void;
	createCalls: unknown[];
	openCalls: number;
	destroyCalls: number;
}

function installFakeBankGlobal(opts: FakeBankHandlerOptions = {}): {
	handler: FakeBankHandler;
	reset: () => void;
} {
	const handler: FakeBankHandler = {
		open: () => undefined,
		exit: () => undefined,
		destroy: () => undefined,
		createCalls: [],
		openCalls: 0,
		destroyCalls: 0,
	};
	const create = (config: unknown): unknown => {
		handler.createCalls.push(config);
		const c = config as {
			onSuccess?: (pt: string, m: { account_id?: string }) => void;
			onExit?: (err: { error_code?: string } | null, meta: unknown) => void;
		};
		return {
			open: (): void => {
				handler.openCalls++;
				if (opts.autoSuccess) {
					c.onSuccess?.(opts.autoSuccess.publicToken, {
						account_id: opts.autoSuccess.accountId,
					});
				}
				if (opts.autoExit) {
					c.onExit?.(
						opts.autoExit.code ? { error_code: opts.autoExit.code } : null,
						opts.autoExit.message,
					);
				}
			},
			exit: (): void => undefined,
			destroy: (): void => {
				handler.destroyCalls++;
			},
		};
	};
	// biome-ignore lint/suspicious/noExplicitAny: vendor global has no public type
	(window as any).Plaid = { create };
	return {
		handler,
		reset(): void {
			(window as { Plaid?: unknown }).Plaid = undefined;
		},
	};
}

function clearScripts(): void {
	for (const s of document.querySelectorAll(
		`script[src="${BANK_LINK_SCRIPT_URL}"]`,
	)) {
		s.remove();
	}
}

const fakeInjection = (): Promise<void> => Promise.resolve();

describe("loadBankTokenization — config + create", () => {
	beforeEach(() => {
		clearScripts();
	});

	afterEach(() => {
		clearScripts();
		(window as { Plaid?: unknown }).Plaid = undefined;
	});

	it("passes the linkToken through to Plaid.create", async () => {
		const fake = installFakeBankGlobal();
		try {
			const trigger = document.createElement("button");
			document.body.appendChild(trigger);
			await loadBankTokenization({
				linkToken: "link-sandbox-xxxxx",
				triggerElement: trigger,
				onSuccess: () => undefined,
				onExit: () => undefined,
				injectScript: fakeInjection,
			});
			const cfg = fake.handler.createCalls[0] as { token?: string };
			expect(cfg.token).toBe("link-sandbox-xxxxx");
		} finally {
			fake.reset();
		}
	});

	it("returns a handle with open() and destroy()", async () => {
		const fake = installFakeBankGlobal();
		try {
			const trigger = document.createElement("button");
			document.body.appendChild(trigger);
			const handle = await loadBankTokenization({
				linkToken: "link-x",
				triggerElement: trigger,
				onSuccess: () => undefined,
				onExit: () => undefined,
				injectScript: fakeInjection,
			});
			expect(typeof handle.open).toBe("function");
			expect(typeof handle.destroy).toBe("function");
		} finally {
			fake.reset();
		}
	});

	it("open() invokes the underlying handler open()", async () => {
		const fake = installFakeBankGlobal();
		try {
			const trigger = document.createElement("button");
			document.body.appendChild(trigger);
			const handle = await loadBankTokenization({
				linkToken: "link-x",
				triggerElement: trigger,
				onSuccess: () => undefined,
				onExit: () => undefined,
				injectScript: fakeInjection,
			});
			handle.open();
			expect(fake.handler.openCalls).toBe(1);
		} finally {
			fake.reset();
		}
	});

	it("destroy() invokes the underlying handler destroy()", async () => {
		const fake = installFakeBankGlobal();
		try {
			const trigger = document.createElement("button");
			document.body.appendChild(trigger);
			const handle = await loadBankTokenization({
				linkToken: "link-x",
				triggerElement: trigger,
				onSuccess: () => undefined,
				onExit: () => undefined,
				injectScript: fakeInjection,
			});
			handle.destroy();
			expect(fake.handler.destroyCalls).toBe(1);
		} finally {
			fake.reset();
		}
	});

	it("destroy() is idempotent", async () => {
		const fake = installFakeBankGlobal();
		try {
			const trigger = document.createElement("button");
			document.body.appendChild(trigger);
			const handle = await loadBankTokenization({
				linkToken: "link-x",
				triggerElement: trigger,
				onSuccess: () => undefined,
				onExit: () => undefined,
				injectScript: fakeInjection,
			});
			handle.destroy();
			expect(() => handle.destroy()).not.toThrow();
		} finally {
			fake.reset();
		}
	});
});

describe("loadBankTokenization — onSuccess", () => {
	beforeEach(() => {
		clearScripts();
	});

	afterEach(() => {
		clearScripts();
		(window as { Plaid?: unknown }).Plaid = undefined;
	});

	it("calls onSuccess with the public token + account id", async () => {
		const fake = installFakeBankGlobal({
			autoSuccess: { publicToken: "pub-tok-xxx", accountId: "acct-yyy" },
		});
		try {
			const trigger = document.createElement("button");
			document.body.appendChild(trigger);
			const successes: Array<{ pt: string; ai: string }> = [];
			const handle = await loadBankTokenization({
				linkToken: "link-x",
				triggerElement: trigger,
				onSuccess: (pt, ai) => successes.push({ pt, ai }),
				onExit: () => undefined,
				injectScript: fakeInjection,
			});
			handle.open();
			expect(successes).toEqual([{ pt: "pub-tok-xxx", ai: "acct-yyy" }]);
		} finally {
			fake.reset();
		}
	});

	it("uses an empty account id when metadata omits it", async () => {
		// biome-ignore lint/suspicious/noExplicitAny: vendor global
		(window as any).Plaid = {
			create: (cfg: unknown): { open: () => void; destroy: () => void } => ({
				open: (): void => {
					(cfg as { onSuccess: (pt: string, m: unknown) => void }).onSuccess(
						"pub-tok-x",
						{},
					);
				},
				destroy: (): void => undefined,
			}),
		};
		const trigger = document.createElement("button");
		document.body.appendChild(trigger);
		const successes: Array<{ pt: string; ai: string }> = [];
		const handle = await loadBankTokenization({
			linkToken: "link-x",
			triggerElement: trigger,
			onSuccess: (pt, ai) => successes.push({ pt, ai }),
			onExit: () => undefined,
			injectScript: fakeInjection,
		});
		handle.open();
		expect(successes[0]?.pt).toBe("pub-tok-x");
		expect(successes[0]?.ai).toBe("");
		(window as { Plaid?: unknown }).Plaid = undefined;
	});
});

describe("loadBankTokenization — onExit", () => {
	beforeEach(() => {
		clearScripts();
	});

	afterEach(() => {
		clearScripts();
		(window as { Plaid?: unknown }).Plaid = undefined;
	});

	it("calls onExit(null, null) when the donor closes without error", async () => {
		const fake = installFakeBankGlobal({
			autoExit: { code: null, message: null },
		});
		try {
			const trigger = document.createElement("button");
			document.body.appendChild(trigger);
			const exits: Array<{ c: string | null; m: string | null }> = [];
			const handle = await loadBankTokenization({
				linkToken: "link-x",
				triggerElement: trigger,
				onSuccess: () => undefined,
				onExit: (c, m) => exits.push({ c, m }),
				injectScript: fakeInjection,
			});
			handle.open();
			expect(exits).toHaveLength(1);
			expect(exits[0]?.c).toBeNull();
		} finally {
			fake.reset();
		}
	});

	it("calls onExit(code, _) when an error occurs", async () => {
		const fake = installFakeBankGlobal({
			autoExit: { code: "INSTITUTION_DOWN", message: "bank down" },
		});
		try {
			const trigger = document.createElement("button");
			document.body.appendChild(trigger);
			const exits: Array<{ c: string | null; m: string | null }> = [];
			const handle = await loadBankTokenization({
				linkToken: "link-x",
				triggerElement: trigger,
				onSuccess: () => undefined,
				onExit: (c, m) => exits.push({ c, m }),
				injectScript: fakeInjection,
			});
			handle.open();
			expect(exits[0]?.c).toBe("INSTITUTION_DOWN");
		} finally {
			fake.reset();
		}
	});
});

describe("loadBankTokenization — script load failure", () => {
	beforeEach(() => {
		clearScripts();
	});

	afterEach(() => {
		clearScripts();
		(window as { Plaid?: unknown }).Plaid = undefined;
	});

	it("calls onExit('script_load_failed', _) when injection rejects", async () => {
		const trigger = document.createElement("button");
		document.body.appendChild(trigger);
		const exits: Array<{ c: string | null }> = [];
		await loadBankTokenization({
			linkToken: "link-x",
			triggerElement: trigger,
			onSuccess: () => undefined,
			onExit: (c) => exits.push({ c }),
			injectScript: () =>
				Promise.reject(
					Object.assign(new Error("oops"), { code: "script_load_failed" }),
				),
		});
		expect(exits[0]?.c).toBe("script_load_failed");
	});

	it("calls onExit('script_load_timeout', _) when Plaid never appears", async () => {
		const trigger = document.createElement("button");
		document.body.appendChild(trigger);
		const exits: Array<{ c: string | null }> = [];
		await loadBankTokenization({
			linkToken: "link-x",
			triggerElement: trigger,
			onSuccess: () => undefined,
			onExit: (c) => exits.push({ c }),
			injectScript: fakeInjection,
			pollIntervalMs: 1,
			pollTimeoutMs: 5,
		});
		expect(exits[0]?.c).toBe("script_load_timeout");
	});
});

describe("loadBankTokenization — vendor visibility (CRITICAL)", () => {
	beforeEach(() => {
		clearScripts();
	});

	afterEach(() => {
		clearScripts();
		(window as { Plaid?: unknown }).Plaid = undefined;
	});

	it("error codes do NOT contain vendor names", async () => {
		const trigger = document.createElement("button");
		document.body.appendChild(trigger);
		const exits: Array<{ c: string | null; m: string | null }> = [];
		await loadBankTokenization({
			linkToken: "link-x",
			triggerElement: trigger,
			onSuccess: () => undefined,
			onExit: (c, m) => exits.push({ c, m }),
			injectScript: fakeInjection,
			pollIntervalMs: 1,
			pollTimeoutMs: 5,
		});
		for (const e of exits) {
			expect(e.c).not.toMatch(/\bplaid\b/i);
			expect(e.m).not.toMatch(/\bplaid\b/i);
		}
	});
});
