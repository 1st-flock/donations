// Give inside the player, end to end, on one computer, against the card processor's SANDBOX.
//
//   viewer on the watch page (main-website, vite)               SITE   (default http://localhost:3000)
//   -> Give -> panel -> give session from main-api              API    (default http://localhost:8000)
//   -> the give frame (workers/donations-sdk-router, wrangler dev, its real policy enforced)
//                                                               FRAME_ORIGIN (default http://localhost:8787)
//   -> the processor's sandbox card fields -> a sandbox test card
//   -> confirm -> main-api charges the sandbox merchant, records the donation, tags it as this stream's gift
//   -> stub-streaming-api.mjs (loopback stand-in for streaming-api) -> the live-room Worker (wrangler dev)
//   -> the watch page's room socket receives the gift: amount only.
//
// Scenarios: success (covered fees on), declined, the church unable to take gifts at confirm (503), a
// session expired at open and at payment (410). Every scenario fails on any Content-Security-Policy
// violation. Exits non-zero on any failed assertion.
//
// Services it expects, all on loopback (nothing here talks to a deployed host; the processor's sandbox
// is reached only by the browser, from the frame):
//   - main-api with LOCAL_DEV=true, a throwaway database seeded with one church whose merchant row holds
//     a SANDBOX merchant's API key and web-payments token, STREAMING_API_BASE_URL at the stand-in,
//     LIVE_GIVING_CHECKOUT_URL=${FRAME_ORIGIN}/v1/give, LIVE_GIVING_SESSION_SECRET from GIVE_SECRET_FILE,
//     CORS_ALLOWED_ORIGINS=${SITE};
//   - the live-room Worker (streaming-api repo, workers/streaming-live): npx wrangler dev, logs to ROOM_LOG;
//   - node stub-streaming-api.mjs (see its header), logging to STUB_LOG;
//   - this repo's router: wrangler dev --local, with the built bundle, its compute-sri manifest and the
//     v1 alias put into local R2 (wrangler r2 object put --local);
//   - main-website: vite --port 3000 with VITE_API_URL=${API}.
// Env: OUT, PID, CHURCH_ID, PGURL, GIVE_SECRET_FILE, MAIN_API_DIR, PY (main-api's python), STUB_LOG,
//      ROOM_LOG, PLAYWRIGHT_FROM (a package.json whose node_modules has playwright).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(process.env.PLAYWRIGHT_FROM ?? new URL("../package.json", import.meta.url).href);
const { chromium } = require("playwright");

const OUT = process.env.OUT;
mkdirSync(OUT, { recursive: true });
const SITE = process.env.SITE ?? "http://localhost:3000";
const API = process.env.API ?? "http://localhost:8000";
const FRAME_ORIGIN = process.env.FRAME_ORIGIN ?? "http://localhost:8787";
const STUB_LOG = process.env.STUB_LOG;
const ROOM_LOG = process.env.ROOM_LOG;
const PID = process.env.PID;
const CHURCH = process.env.CHURCH_ID;
const SUCCESS = "4111111111111111"; // processor's published sandbox success card (Visa)
// The processor's published failure card (4012888888881881, docs "Test Card Payment Methods (Legacy)")
// is APPROVED on this sandbox merchant, whose card vendor is BlockChyp's test gateway: run 1 recorded a
// $26.42 donation with it. BlockChyp's published adverse-event trigger declines: card 4111 1111 1111 1129
// at exactly $201.00 (docs.blockchyp.com, "Adverse Event Cards and Trigger Amounts").
const DECLINE = "4111111111111129";
const DECLINE_AMOUNT = "201.00";
const DONOR = { first: "Ruthanne", last: "Quillfeather", email: "ruthanne.quillfeather@example.com" };
const results = [];
let current = null;
const closing = [];

const sql = (q) =>
	execFileSync("psql", [process.env.PGURL, "-At", "-F", "\t", "-c", q], { encoding: "utf8" }).trim();

function mintSession(secondsLeft) {
	// A real session, signed by main-api's own code with the local server's secret, ending soon.
	return execFileSync(
		process.env.PY,
		[
			"-c",
			`import sys,datetime as d\nfrom uuid import UUID\nfrom app.services.streaming import give_session as g\nnow=d.datetime.now(d.UTC)-d.timedelta(seconds=g.SESSION_SECONDS-${secondsLeft})\nt,x=g.mint(UUID('${CHURCH}'),'${PID}',now=now)\nprint(t)`,
		],
		{
			cwd: process.env.MAIN_API_DIR,
			encoding: "utf8",
			env: {
				...process.env,
				LIVE_GIVING_SESSION_SECRET: readFileSync(process.env.GIVE_SECRET_FILE, "utf8").trim(),
				LOCAL_DEV: "true",
				API_LOG_LEVEL: "ERROR",
				DB_ENDPOINT: "127.0.0.1",
				DB_PORT: "55473",
				DB_NAME: "give_e2e",
				DB_USER: "testuser",
				DB_PASSWORD: "x",
			},
		},
	)
		.trim()
		.split("\n")
		.pop();
}

async function open(browser, label, { fakeSession } = {}) {
	const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
	await context.addInitScript(() => {
		document.addEventListener("securitypolicyviolation", (e) => {
			console.log(
				`CSPV ${JSON.stringify({ doc: location.origin + location.pathname, directive: e.effectiveDirective, blocked: e.blockedURI, source: e.sourceFile })}`,
			);
		});
	});
	const seen = { console: [], embed: [], ws: [], give: [] };
	context.on("response", async (r) => {
		const req = r.request();
		const u = new URL(req.url());
		if (u.origin === API && u.pathname.startsWith("/v1/embed/") && req.method() !== "OPTIONS") {
			const h = await req.allHeaders();
			seen.embed.push({
				path: u.pathname,
				status: r.status(),
				origin: h.origin ?? null,
				session: Boolean(h["x-flock-give-session"]),
				pk: h["x-flock-pk"] ?? null,
			});
		}
	});
	if (fakeSession) {
		await context.route(`${API}/v1/public/streaming/watch/*/streams/*/give`, (route) =>
			route.fulfill({
				status: 200,
				contentType: "application/json",
				headers: { "access-control-allow-origin": "*" },
				body: JSON.stringify({ session: fakeSession, expires_at: new Date(Date.now() + 60_000).toISOString(), checkout_url: `${FRAME_ORIGIN}/v1/give` }),
			}),
		);
	}
	const page = await context.newPage();
	current = { page, label };
	page.on("console", (m) => seen.console.push({ type: m.type(), text: m.text() }));
	page.on("pageerror", (e) => seen.console.push({ type: "pageerror", text: e.message }));
	page.on("websocket", (ws) => {
		ws.on("framereceived", (f) => seen.ws.push({ dir: "in", payload: String(f.payload) }));
		ws.on("framesent", (f) => seen.ws.push({ dir: "out", payload: String(f.payload) }));
	});
	await page.goto(`${SITE}/watch/grace-church/${PID}`);
	await page.waitForSelector('[data-testid="stage"]', { timeout: 30_000 });
	const stage = page.getByTestId("stage");
	const box = await stage.boundingBox();
	await stage.hover({ position: { x: box.width / 3, y: box.height / 3 } });
	await stage.hover({ position: { x: box.width / 3 + 3, y: box.height / 3 + 3 } });
	await page.getByRole("button", { name: "Give", exact: true }).click();
	return { context, page, seen, label };
}

async function formOf(o) {
	await o.page.waitForSelector('[data-testid="give-panel"][data-phase="ready"]', { timeout: 30_000 });
	const form = await (await o.page.waitForSelector('[data-testid="give-frame"]')).contentFrame();
	await form.waitForSelector("text=Grace Church", { timeout: 20_000 });
	return form;
}

async function toCard(o, form, { amount, coverFees = true } = {}) {
	if (amount) await form.locator("#donation-custom-amount").fill(amount);
	else await form.getByRole("button", { name: "$25" }).first().click();
	await form.locator("#donor-first-name").fill(DONOR.first);
	await form.locator("#donor-last-name").fill(DONOR.last);
	await form.locator("#donor-email").fill(DONOR.email);
	// The state picker exactly as a viewer uses it (it is the form's dropdown).
	const state = form.locator("#donor-billing-state");
	if ((await state.evaluate((el) => el.tagName)) === "SELECT") await state.selectOption({ label: "New York" });
	else {
		await state.click();
		await form.getByRole("option", { name: "New York" }).click();
	}
	await form.locator("#donor-billing-zip").fill("10001");
	await form.getByRole("button", { name: "Next" }).click();
	await form.getByText("Credit/Debit Card", { exact: true }).click();
	if (!coverFees) {
		const sw = form.getByRole("switch").first();
		if ((await sw.getAttribute("aria-checked")) === "true") await sw.click();
	}
	await form.getByRole("button", { name: "Next" }).click();
	await form.waitForSelector("#fst-payments-card-expiry", { timeout: 20_000 });
	await o.page.waitForFunction(() => document.querySelector('[data-testid="give-frame"]') !== null);
	const num = await waitFrame(o.page, "staxjs-number-fst-payments-card-number");
	const cvv = await waitFrame(o.page, "staxjs-cvv-fst-payments-card-cvv");
	return { num, cvv };
}

async function waitFrame(page, name) {
	for (let i = 0; i < 100; i++) {
		const f = page.frame({ name });
		if (f && (await f.locator("input").count().catch(() => 0)) > 0) return f;
		await page.waitForTimeout(200);
	}
	throw new Error(`no ${name} frame`);
}

async function fillCard(o, form, fields, card) {
	await form.locator("#fst-payments-card-name").fill(`${DONOR.first} ${DONOR.last}`);
	await form.locator("#fst-payments-card-expiry").pressSequentially("1230", { delay: 30 });
	await fields.num.locator("input").first().pressSequentially(card, { delay: 30 });
	await fields.cvv.locator("input").first().pressSequentially("123", { delay: 30 });
	await o.page.waitForTimeout(500);
}

async function pay(o, form) {
	// The reCAPTCHA badge sits over the button's right end in a narrow panel; press its left end.
	await o.page.mouse.move(5, 5);
	await form.getByRole("button", { name: "Pay" }).click({ position: { x: 24, y: 12 } });
}

function violations(o) {
	return o.seen.console.filter((c) => c.text.startsWith("CSPV") || /violates the following Content Security Policy/.test(c.text));
}

function gifts(o) {
	return o.seen.ws
		.filter((f) => f.dir === "in")
		.flatMap((f) => {
			try {
				const m = JSON.parse(f.payload);
				return m.type === "highlight" ? [m] : [];
			} catch {
				return [];
			}
		});
}

const counts = () => ({
	donations: Number(sql(`select count(*) from donations where church_id='${CHURCH}'`)),
	gifts: Number(sql(`select count(*) from streaming_live_gifts where church_id='${CHURCH}'`)),
	highlights: readFileSync(STUB_LOG, "utf8").split("\n").filter((l) => l.includes('"forwarded"')).length,
});

async function scenario(name, fn) {
	if (process.env.ONLY && !name.startsWith(process.env.ONLY)) return;
	const started = Date.now();
	try {
		const detail = await fn();
		results.push({ name, ok: true, ms: Date.now() - started, ...detail });
		console.log(`PASS ${name}`);
	} catch (e) {
		try {
			if (current) {
				await current.page.screenshot({ path: `${OUT}/zz-fail-${current.label}.png` });
				const f = current.page.frames().find((x) => x.url().startsWith(FRAME_ORIGIN));
				if (f) writeFileSync(`${OUT}/zz-fail-${current.label}.txt`, await f.evaluate(() => document.body.innerText));
			}
		} catch {}
		results.push({ name, ok: false, ms: Date.now() - started, error: String(e?.stack ?? e).slice(0, 1500) });
		console.log(`FAIL ${name}: ${String(e).slice(0, 400)}`);
	}
	for (const c of closing.splice(0)) await c.close().catch(() => {});
}

const browser = await chromium.launch();

// ------------------------------------------------------------------ success
await scenario("success: sandbox card, covered fees, the room floats the chosen amount only", async () => {
	const before = counts();
	const o = await open(browser, "success");
	try {
		const form = await formOf(o);
		await o.page.screenshot({ path: `${OUT}/success-1-panel.png` });
		const fields = await toCard(o, form);
		await fillCard(o, form, fields, SUCCESS);
		await o.page.screenshot({ path: `${OUT}/success-2-card.png` });
		await pay(o, form);
		await form.waitForSelector("text=Thank you for your gift!", { timeout: 45_000 });
		await o.page.waitForTimeout(700);
		await o.page.screenshot({ path: `${OUT}/success-3-thanks-and-float.png` });
		// The float, seen on the stage while the panel is still open.
		for (let i = 0; i < 40 && gifts(o).length === 0; i++) await o.page.waitForTimeout(250);
		await o.page.screenshot({ path: `${OUT}/success-4-float.png` });
		await form.getByRole("button", { name: "Close" }).click();
		await o.page.waitForTimeout(400);
		await o.page.screenshot({ path: `${OUT}/success-5-closed.png` });
		const after = counts();
		assert.equal(after.donations, before.donations + 1, "one donation recorded");
		assert.equal(after.gifts, before.gifts + 1, "one live gift recorded");
		const row = sql(
			`select d.id, d.gross_amount, d.net_amount, d.cover_fees, d.status, (d.processor_transaction_id is not null), d.fee_amount from donations d where d.church_id='${CHURCH}' order by d.created_at desc limit 1`,
		).split("\t");
		const gift = sql(
			`select stream_id, amount_display, show_name, coalesce(message,'<null>'), highlight_posted_at is not null, coalesce(highlight_error,'<none>') from streaming_live_gifts where donation_id='${row[0]}'`,
		).split("\t");
		const g = gifts(o).find((m) => m.id === `donation-${row[0]}`);
		assert.ok(g, "the room delivered this donation's gift to the viewer's socket");
		assert.deepEqual(Object.keys(g).sort(), ["amount_display", "at", "id", "kind", "type"], "gift frame carries the amount only");
		assert.equal(g.amount_display, "$25", "the donor-chosen amount, before covered fees");
		assert.equal(gift[0], PID);
		assert.equal(gift[1], "$25");
		assert.equal(gift[2], "f", "show_name false");
		assert.equal(gift[3], "<null>", "no message");
		assert.equal(gift[4], "t", "highlight posted");
		// No donor name or email anywhere a viewer could reach: room frames, the watch page, the room's log.
		const viewerVisible = [
			...o.seen.ws.map((f) => f.payload),
			await o.page.evaluate(() => document.body.innerText),
			readFileSync(ROOM_LOG, "utf8"),
			readFileSync(STUB_LOG, "utf8"),
		].join("\n");
		for (const s of [DONOR.first, DONOR.last, DONOR.email]) assert.ok(!viewerVisible.includes(s), `"${s}" never reaches a viewer surface`);
		const v = violations(o);
		assert.deepEqual(v, [], "no CSP violations");
		assert.ok(o.seen.embed.length >= 4 && o.seen.embed.every((r) => r.session && r.pk === null && r.origin === FRAME_ORIGIN), "embed calls carry the session, never a key, from the frame's origin");
		// Chat line for the gift, once the chat is back.
		const chatText = await o.page.evaluate(() => document.body.innerText);
		writeFileSync(`${OUT}/success-page-text.txt`, chatText);
		return {
			donation: { id: row[0], fee_amount: row[6], gross_amount_charged: row[1], net_amount: row[2], cover_fees: row[3], status: row[4], processor_txn_present: row[5] },
			live_gift: { stream_id: gift[0], amount_display: gift[1], show_name: gift[2], message: gift[3], posted: gift[4], error: gift[5] },
			room_frame: g,
			embed_calls: o.seen.embed,
			csp_violations: v.length,
		};
	} finally {
		writeFileSync(`${OUT}/success-console.json`, JSON.stringify(o.seen.console, null, 1));
		writeFileSync(`${OUT}/success-ws.json`, JSON.stringify(o.seen.ws, null, 1));
		closing.push(o.context);
	}
});

// ------------------------------------------------------------------ declined
await scenario("declined: the card vendor's published decline trigger -> a calm failure, nothing recorded, nothing floats", async () => {
	const before = counts();
	const o = await open(browser, "declined");
	try {
		const form = await formOf(o);
		const fields = await toCard(o, form, { amount: DECLINE_AMOUNT, coverFees: false });
		const review = await form.evaluate(() => document.body.innerText);
		assert.match(review, /Total\s*\$201\.00/, "the trigger amount is exactly what is charged");
		await fillCard(o, form, fields, DECLINE);
		await pay(o, form);
		await form.waitForSelector("text=/couldn.t process that payment/i", { timeout: 45_000 });
		await o.page.waitForTimeout(2500);
		await o.page.screenshot({ path: `${OUT}/declined-1.png` });
		const text = await form.evaluate(() => document.body.innerText);
		writeFileSync(`${OUT}/declined-form-text.txt`, text);
		const after = counts();
		assert.equal(after.donations, before.donations, "no donation recorded");
		assert.equal(after.gifts, before.gifts, "no live gift recorded");
		assert.equal(after.highlights, before.highlights, "nothing sent to the room");
		assert.equal(gifts(o).filter((m) => !o.seen.ws.slice(0, 1).some((f) => f.payload.includes(m.id))).length, 0, "no new gift frame");
		const confirm = o.seen.embed.find((r) => r.path.endsWith("/confirm"));
		assert.equal(confirm?.status, 402, "confirm answers 402");
		assert.deepEqual(violations(o), [], "no CSP violations");
		assert.doesNotMatch(text, /stax|blockchyp|fattmerchant|processor/i, "no vendor named to the donor");
		return { confirm_status: confirm?.status, shown: text.match(/We couldn.t process[^\n]*/)?.[0] ?? null };
	} finally {
		writeFileSync(`${OUT}/declined-console.json`, JSON.stringify(o.seen.console, null, 1));
		closing.push(o.context);
	}
});

// ------------------------------------------------- church stops taking gifts at confirm
await scenario("unavailable: the church stops taking gifts between session and confirm -> 503, no charge", async () => {
	const before = counts();
	const o = await open(browser, "unavailable");
	let flipped = false;
	try {
		const form = await formOf(o);
		const fields = await toCard(o, form);
		await fillCard(o, form, fields, SUCCESS);
		// Turn the merchant off at the exact moment confirm is sent (the embed session already exists).
		await o.context.route(`${API}/v1/embed/sessions/*/confirm`, async (route) => {
			if (route.request().method() === "POST" && !flipped) {
				sql(`update connect_accounts set charges_enabled=false where church_id='${CHURCH}'`);
				flipped = true;
			}
			await route.continue();
		});
		await pay(o, form);
		for (let i = 0; i < 120 && !o.seen.embed.some((r) => r.path.endsWith("/confirm") && r.status); i++) await o.page.waitForTimeout(250);
		await o.page.waitForTimeout(2500);
		await o.page.screenshot({ path: `${OUT}/unavailable-1.png` });
		const text = await form.evaluate(() => document.body.innerText);
		writeFileSync(`${OUT}/unavailable-form-text.txt`, text);
		const confirm = o.seen.embed.find((r) => r.path.endsWith("/confirm"));
		assert.equal(confirm?.status, 503, "confirm answers 503");
		const after = counts();
		assert.equal(after.donations, before.donations, "no donation recorded");
		assert.equal(after.highlights, before.highlights, "nothing sent to the room");
		assert.deepEqual(violations(o), [], "no CSP violations");
		return { embed_calls: o.seen.embed, shown: text.slice(0, 400) };
	} finally {
		if (flipped) sql(`update connect_accounts set charges_enabled=true where church_id='${CHURCH}'`);
		writeFileSync(`${OUT}/unavailable-console.json`, JSON.stringify(o.seen.console, null, 1));
		closing.push(o.context);
	}
});

// ------------------------------------------------------------- expired at open
await scenario("expired at open: a session past its time -> 410, the frame says the session ended", async () => {
	const o = await open(browser, "expired-open", { fakeSession: mintSession(-5) });
	try {
		// The frame reports the session ended; the panel takes the frame down and says so itself.
		await o.page.waitForSelector('[data-testid="give-panel"]', { timeout: 20_000 });
		await o.page.getByText("This giving session has ended.").waitFor({ timeout: 20_000 });
		await o.page.waitForTimeout(500);
		await o.page.screenshot({ path: `${OUT}/expired-open-1.png` });
		assert.equal(await o.page.getByRole("button", { name: "Start again" }).count(), 1, "the panel offers to start again");
		assert.equal(await o.page.locator('[data-testid="give-frame"]').count(), 0, "the frame is gone");
		const cfg = o.seen.embed.find((r) => r.path === "/v1/embed/config");
		assert.equal(cfg?.status, 410, "config answers 410");
		const panel = await o.page.getByTestId("give-panel").innerText();
		writeFileSync(`${OUT}/expired-open-panel.txt`, panel);
		assert.deepEqual(violations(o), [], "no CSP violations");
		return { config_status: cfg?.status, panel: panel.slice(0, 300) };
	} finally {
		closing.push(o.context);
	}
});

// ---------------------------------------------------------- expired at payment
await scenario("expired at payment: the session ends while the donor types -> 410, no charge", async () => {
	const before = counts();
	const o = await open(browser, "expired-pay", { fakeSession: mintSession(40) });
	const t0 = Date.now();
	try {
		const form = await formOf(o);
		const fields = await toCard(o, form);
		await fillCard(o, form, fields, SUCCESS);
		const wait = 42_000 - (Date.now() - t0);
		if (wait > 0) await o.page.waitForTimeout(wait);
		await pay(o, form);
		for (let i = 0; i < 120 && !o.seen.embed.some((r) => r.status === 410); i++) await o.page.waitForTimeout(250);
		await o.page.waitForTimeout(2500);
		await o.page.screenshot({ path: `${OUT}/expired-pay-1.png` });
		const text = await form.evaluate(() => document.body.innerText);
		writeFileSync(`${OUT}/expired-pay-form-text.txt`, text);
		const gone = o.seen.embed.find((r) => r.status === 410);
		assert.ok(gone, "an embed call answered 410");
		const after = counts();
		assert.equal(after.donations, before.donations, "no donation recorded");
		assert.equal(after.highlights, before.highlights, "nothing sent to the room");
		assert.deepEqual(violations(o), [], "no CSP violations");
		return { first_410: gone, embed_calls: o.seen.embed, shown: text.slice(0, 400) };
	} finally {
		closing.push(o.context);
	}
});

await browser.close();
writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
