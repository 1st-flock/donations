// Give inside the player, end to end, on one computer, against the card processor's SANDBOX.
//
//   viewer on the watch page (main-website, vite)               SITE   (default http://localhost:3000)
//   -> Give -> panel -> give session from main-api              API    (default http://localhost:8000)
//   -> the give frame (the router, from the 1st-flock/donations-router repository, its real policy enforced)
//                                                               FRAME_ORIGIN (default http://localhost:8787)
//   -> the processor's sandbox card fields -> a sandbox test card
//   -> confirm -> main-api charges the sandbox merchant, records the donation, tags it as this stream's gift
//   -> stub-streaming-api.mjs (loopback stand-in for streaming-api) -> the live-room Worker (wrangler dev)
//   -> the watch page's room socket receives the gift: amount only.
//
// Scenarios: success (covered fees on), declined, the church unable to take gifts at confirm (503), a
// session expired at open and at payment (410); then, in the player embedded in a church's page at
// 320 px and 560x315: a declined card's error beside Pay, in view and announced; reCAPTCHA's badge
// hidden with Google's notice shown and Pay clear; the card fields in the dark and light themes;
// Plaid Link opening and drawing inside the frame (Plaid's sandbox); and a bank account typed by
// hand, charged on the processor's sandbox. Every scenario fails on any Content-Security-Policy
// violation in the give frame. Exits non-zero on any failed assertion.
//
// Services it expects, all on loopback (nothing here talks to a deployed host; the processor's sandbox
// is reached only by the browser, from the frame):
//   - main-api with LOCAL_DEV=true, a throwaway database seeded with one church whose merchant row holds
//     a SANDBOX merchant's API key and web-payments token, STREAMING_API_BASE_URL at the stand-in,
//     LIVE_GIVING_CHECKOUT_URL=${FRAME_ORIGIN}/v1/give, LIVE_GIVING_SESSION_SECRET from GIVE_SECRET_FILE,
//     CORS_ALLOWED_ORIGINS=${SITE};
//   - the live-room Worker (streaming-api repo, workers/streaming-live): npx wrangler dev, logs to ROOM_LOG;
//   - node stub-streaming-api.mjs (see its header), logging to STUB_LOG;
//   - the router (1st-flock/donations-router) on FRAME_ORIGIN, serving this repo's built bundle, its
//     compute-sri manifest and the v1 alias (it reads them from an R2-compatible bucket; see its README);
//   - main-website: vite --port 3000 with VITE_API_URL=${API}.
// Env: OUT, PID, CHURCH_ID, PGURL, GIVE_SECRET_FILE, MAIN_API_DIR, PY (main-api's python), STUB_LOG,
//      ROOM_LOG, PLAYWRIGHT_FROM (a package.json whose node_modules has playwright).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { processorBrandWords } from "../lib/processor-brands.mjs";

const require = createRequire(
	process.env.PLAYWRIGHT_FROM ??
		new URL("../package.json", import.meta.url).href,
);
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
const DONOR = {
	first: "Ruthanne",
	last: "Quillfeather",
	email: "ruthanne.quillfeather@example.com",
};
// The donor who asks to be shown with her gift: a different person, so the unnamed scenario's
// "Ruthanne never reaches a viewer" still means something with her gift in the room's history.
const NAMED_DONOR = {
	first: "Marisol",
	last: "Quintanilla",
	email: "marisol.quintanilla@example.com",
};
// The processor's published ACH sandbox values: this routing number with this account succeeds.
const ACH_OK = { routing: "021000021", account: "9876543210" };
// A church's own page embedding the player with its own snippet, on a loopback origin the local give
// frame's frame-ancestors admits. A real server (not context.route): Chromium's local-network checks
// refuse a localhost frame inside a page that has no network address of its own.
const churchSite = http.createServer((req, res) => {
	const q = new URL(req.url ?? "/", "http://x").searchParams;
	const [w, h, theme] = [
		Number(q.get("w")) || 560,
		Number(q.get("h")) || 315,
		q.get("theme") === "light" ? "light" : "dark",
	];
	res.setHeader("content-type", "text/html; charset=utf-8");
	const head =
		'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Grace Church</title></head>';
	const body =
		'<body style="margin:0;padding:8px;font-family:sans-serif"><h1 style="font-size:16px;margin:0 0 8px">Grace Church</h1>';
	const player = `<iframe src="${SITE}/watch/grace-church/${PID}?embed=1&theme=${theme}" width="${w}" height="${h}" style="border:0" allow="autoplay; fullscreen; picture-in-picture; payment" allowfullscreen title="Grace Church live stream"></iframe>`;
	res.end(`${head}${body}${player}</body></html>`);
});
await new Promise((done) => churchSite.listen(0, "127.0.0.1", done));
const CHURCH_SITE = `http://127.0.0.1:${churchSite.address().port}`;
const results = [];
let current = null;
const closing = [];

const sql = (q) =>
	execFileSync("psql", [process.env.PGURL, "-At", "-F", "\t", "-c", q], {
		encoding: "utf8",
	}).trim();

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
				LIVE_GIVING_SESSION_SECRET: readFileSync(
					process.env.GIVE_SECRET_FILE,
					"utf8",
				).trim(),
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

async function open(
	browser,
	label,
	{
		fakeSession,
		embed = null,
		colorScheme = "dark",
		viewport = { width: 1280, height: 860 },
	} = {},
) {
	const context = await browser.newContext({ viewport, colorScheme });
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
		if (
			u.origin === API &&
			u.pathname.startsWith("/v1/embed/") &&
			req.method() !== "OPTIONS"
		) {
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
		await context.route(
			`${API}/v1/public/streaming/watch/*/streams/*/give`,
			(route) =>
				route.fulfill({
					status: 200,
					contentType: "application/json",
					headers: { "access-control-allow-origin": "*" },
					body: JSON.stringify({
						session: fakeSession,
						expires_at: new Date(Date.now() + 60_000).toISOString(),
						checkout_url: `${FRAME_ORIGIN}/v1/give`,
					}),
				}),
		);
	}
	const page = await context.newPage();
	current = { page, label };
	page.on("console", (m) =>
		seen.console.push({ type: m.type(), text: m.text() }),
	);
	page.on("pageerror", (e) =>
		seen.console.push({ type: "pageerror", text: e.message }),
	);
	page.on("websocket", (ws) => {
		ws.on("framereceived", (f) =>
			seen.ws.push({ dir: "in", payload: String(f.payload) }),
		);
		ws.on("framesent", (f) =>
			seen.ws.push({ dir: "out", payload: String(f.payload) }),
		);
	});
	let watch = page;
	if (embed) {
		await page.goto(
			`${CHURCH_SITE}/?w=${embed.width}&h=${embed.height}&theme=${colorScheme}`,
		);
		watch = await (await page.waitForSelector("iframe")).contentFrame();
	} else {
		await page.goto(`${SITE}/watch/grace-church/${PID}`);
	}
	await watch.waitForSelector('[data-testid="stage"]', { timeout: 30_000 });
	const stage = watch.getByTestId("stage");
	const box = await stage.boundingBox();
	await stage.hover({ position: { x: box.width / 3, y: box.height / 3 } });
	await stage.hover({
		position: { x: box.width / 3 + 3, y: box.height / 3 + 3 },
	});
	await watch.getByRole("button", { name: "Give", exact: true }).click();
	return { context, page, watch, seen, label };
}

async function formOf(o) {
	await o.watch.waitForSelector(
		'[data-testid="give-panel"][data-phase="ready"]',
		{ timeout: 30_000 },
	);
	const form = await (
		await o.watch.waitForSelector('[data-testid="give-frame"]')
	).contentFrame();
	await form.waitForSelector("text=Grace Church", { timeout: 20_000 });
	return form;
}

async function toReview(
	o,
	form,
	{
		amount,
		coverFees = true,
		method = "Credit/Debit Card",
		anonymous = false,
		showName = false,
		donor = DONOR,
	} = {},
) {
	if (amount) await form.locator("#donation-custom-amount").fill(amount);
	else await form.getByRole("button", { name: "$25" }).first().click();
	if (anonymous) {
		await form.getByRole("switch", { name: /donate anonymously/i }).click();
	} else {
		await form.locator("#donor-first-name").fill(donor.first);
		await form.locator("#donor-last-name").fill(donor.last);
		await form.locator("#donor-email").fill(donor.email);
	}
	if (showName)
		await form
			.getByRole("checkbox", { name: "Show my name on screen" })
			.check();
	// The state picker exactly as a viewer uses it (it is the form's dropdown).
	const state = form.locator("#donor-billing-state");
	if ((await state.evaluate((el) => el.tagName)) === "SELECT")
		await state.selectOption({ label: "New York" });
	else {
		await state.click();
		await form.getByRole("option", { name: "New York" }).click();
	}
	await form.locator("#donor-billing-zip").fill("10001");
	await form.getByRole("button", { name: "Next" }).click();
	await form.getByText(method, { exact: true }).click();
	if (!coverFees) {
		const sw = form.getByRole("switch").first();
		if ((await sw.getAttribute("aria-checked")) === "true") await sw.click();
	}
	await form.getByRole("button", { name: "Next" }).click();
	await form.getByText("Review & Pay").waitFor({ timeout: 20_000 });
}

async function toCard(o, form, opts = {}) {
	await toReview(o, form, opts);
	await form.waitForSelector("#fst-payments-card-expiry", { timeout: 20_000 });
	const num = await waitFrame(form, "fst-payments-card-number");
	const cvv = await waitFrame(form, "fst-payments-card-cvv");
	return { num, cvv };
}

// The processor's script puts each hosted card field (number, CVV) in an
// iframe inside the mount point our form gives it. Found by that mount
// point's id, never by the iframe's own name, which the processor chooses.
// `form` is the give frame itself: the mount points live inside it, so a
// page-level locator (which does not enter iframes) would never see them.
async function waitFrame(form, mountId) {
	for (let i = 0; i < 100; i++) {
		const handle = await form
			.locator(`#${mountId} iframe`)
			.first()
			.elementHandle({ timeout: 200 })
			.catch(() => null);
		const f = handle ? await handle.contentFrame() : null;
		if (
			f &&
			(await f
				.locator("input")
				.count()
				.catch(() => 0)) > 0
		)
			return f;
		await form.waitForTimeout(200);
	}
	throw new Error(`no card field frame in #${mountId}`);
}

async function fillCard(o, form, fields, card) {
	await form
		.locator("#fst-payments-card-name")
		.fill(`${DONOR.first} ${DONOR.last}`);
	await form
		.locator("#fst-payments-card-expiry")
		.pressSequentially("1230", { delay: 30 });
	await fields.num
		.locator("input")
		.first()
		.pressSequentially(card, { delay: 30 });
	await fields.cvv
		.locator("input")
		.first()
		.pressSequentially("123", { delay: 30 });
	await o.page.waitForTimeout(500);
}

async function pay(o, form) {
	// reCAPTCHA's badge no longer sits over the button's right end: press the button where a donor does.
	await form.getByRole("button", { name: "Pay" }).click();
}

function violations(o) {
	// The give frame's own policy. (Plaid's and the card vendor's frames have policies of their own.)
	return o.seen.console.filter(
		(c) =>
			(c.text.startsWith("CSPV") &&
				c.text.includes(`"doc":"${FRAME_ORIGIN}`)) ||
			(/violates the following Content Security Policy/.test(c.text) &&
				!/plaid\.com|blockchyp\.com|google\.com|gstatic\.com/.test(c.text)),
	);
}

/** Where the Pay button, the payment error and reCAPTCHA's badge are, inside the give frame. */
async function payLayout(form) {
	return form.evaluate(() => {
		const r = (el) => {
			if (!el) return null;
			const b = el.getBoundingClientRect();
			return {
				top: Math.round(b.top),
				bottom: Math.round(b.bottom),
				left: Math.round(b.left),
				right: Math.round(b.right),
			};
		};
		const pay = [...document.querySelectorAll("button")].find(
			(b) => b.textContent.trim() === "Pay",
		);
		const alert = document.querySelector('[role="alert"]');
		const badge = document.querySelector(".grecaptcha-badge");
		const pb = pay?.getBoundingClientRect();
		const atRightEnd = pb
			? document.elementFromPoint(pb.right - 6, pb.top + pb.height / 2)
			: null;
		const notice = document.querySelector("[data-recaptcha-notice]");
		return {
			viewport: { width: innerWidth, height: innerHeight },
			pay: r(pay),
			alert: r(alert),
			alertWords: r(alert?.querySelector("span")),
			alertText: alert?.textContent ?? null,
			alertIsAfterPay: Boolean(
				pay &&
					alert &&
					pay.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING,
			),
			alerts: document.querySelectorAll('[role="alert"]').length,
			payRightEndIsPay: Boolean(pay && atRightEnd && pay.contains(atRightEnd)),
			badge: badge
				? { visibility: getComputedStyle(badge).visibility, rect: r(badge) }
				: null,
			notice: notice ? { text: notice.textContent, rect: r(notice) } : null,
		};
	});
}

/** Mean colour of a screenshot region, decoded by the browser itself (a canvas over the PNG). */
async function meanColour(browser, png) {
	const p = await browser.newPage();
	try {
		return await p.evaluate(async (b64) => {
			const img = new Image();
			img.src = `data:image/png;base64,${b64}`;
			await img.decode();
			const c = document.createElement("canvas");
			c.width = img.width;
			c.height = img.height;
			const g = c.getContext("2d");
			g.drawImage(img, 0, 0);
			const d = g.getImageData(0, 0, c.width, c.height).data;
			let r = 0;
			let gg = 0;
			let b = 0;
			for (let i = 0; i < d.length; i += 4) {
				r += d[i];
				gg += d[i + 1];
				b += d[i + 2];
			}
			const n = d.length / 4;
			return {
				r: Math.round(r / n),
				g: Math.round(gg / n),
				b: Math.round(b / n),
			};
		}, png.toString("base64"));
	} finally {
		await p.close();
	}
}

const luminance = ({ r, g, b }) =>
	Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);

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
	donations: Number(
		sql(`select count(*) from donations where church_id='${CHURCH}'`),
	),
	gifts: Number(
		sql(
			`select count(*) from streaming_live_gifts where church_id='${CHURCH}'`,
		),
	),
	highlights: readFileSync(STUB_LOG, "utf8")
		.split("\n")
		.filter((l) => l.includes('"forwarded"')).length,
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
				await current.page.screenshot({
					path: `${OUT}/zz-fail-${current.label}.png`,
				});
				const f = current.page
					.frames()
					.find((x) => x.url().startsWith(`${FRAME_ORIGIN}/`));
				if (f)
					writeFileSync(
						`${OUT}/zz-fail-${current.label}.txt`,
						await f.evaluate(() => document.body.innerText),
					);
			}
		} catch {}
		results.push({
			name,
			ok: false,
			ms: Date.now() - started,
			error: String(e?.stack ?? e).slice(0, 1500),
		});
		console.log(`FAIL ${name}: ${String(e).slice(0, 400)}`);
	}
	for (const c of closing.splice(0)) await c.close().catch(() => {});
}

const browser = await chromium.launch();

// ------------------------------------------------------------------ success
await scenario(
	"success: sandbox card, covered fees, named but not on screen -- the room floats the chosen amount only",
	async () => {
		const before = counts();
		const o = await open(browser, "success");
		try {
			const form = await formOf(o);
			await o.page.screenshot({ path: `${OUT}/success-1-panel.png` });
			const fields = await toCard(o, form);
			await fillCard(o, form, fields, SUCCESS);
			await o.page.screenshot({ path: `${OUT}/success-2-card.png` });
			// The wide, docked panel: reCAPTCHA's badge hidden, its notice shown, Pay's right end clear.
			const wide = await payLayout(form);
			writeFileSync(
				`${OUT}/success-wide-layout.json`,
				JSON.stringify(wide, null, 1),
			);
			assert.equal(
				wide.badge?.visibility,
				"hidden",
				"reCAPTCHA's badge is hidden",
			);
			assert.ok(wide.notice, "reCAPTCHA's notice is shown");
			assert.ok(wide.payRightEndIsPay, "nothing covers the right end of Pay");
			await pay(o, form);
			await form.waitForSelector("text=Thank you for your gift!", {
				timeout: 45_000,
			});
			await o.page.waitForTimeout(700);
			await o.page.screenshot({
				path: `${OUT}/success-3-thanks-and-float.png`,
			});
			// The float, seen on the stage while the panel is still open.
			for (let i = 0; i < 40 && gifts(o).length === 0; i++)
				await o.page.waitForTimeout(250);
			await o.page.screenshot({ path: `${OUT}/success-4-float.png` });
			await form.getByRole("button", { name: "Close" }).click();
			await o.page.waitForTimeout(400);
			await o.page.screenshot({ path: `${OUT}/success-5-closed.png` });
			const after = counts();
			assert.equal(
				after.donations,
				before.donations + 1,
				"one donation recorded",
			);
			assert.equal(after.gifts, before.gifts + 1, "one live gift recorded");
			const row = sql(
				`select d.id, d.gross_amount, d.net_amount, d.cover_fees, d.status, (d.processor_transaction_id is not null), d.fee_amount from donations d where d.church_id='${CHURCH}' order by d.created_at desc limit 1`,
			).split("\t");
			const gift = sql(
				`select stream_id, amount_display, show_name, coalesce(message,'<null>'), highlight_posted_at is not null, coalesce(highlight_error,'<none>') from streaming_live_gifts where donation_id='${row[0]}'`,
			).split("\t");
			const g = gifts(o).find((m) => m.id === `donation-${row[0]}`);
			assert.ok(
				g,
				"the room delivered this donation's gift to the viewer's socket",
			);
			assert.deepEqual(
				Object.keys(g).sort(),
				["amount_display", "at", "id", "kind", "type"],
				"gift frame carries the amount only",
			);
			assert.equal(
				g.amount_display,
				"$25",
				"the donor-chosen amount, before covered fees",
			);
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
			for (const s of [DONOR.first, DONOR.last, DONOR.email])
				assert.ok(
					!viewerVisible.includes(s),
					`"${s}" never reaches a viewer surface`,
				);
			const v = violations(o);
			assert.deepEqual(v, [], "no CSP violations");
			assert.ok(
				o.seen.embed.length >= 4 &&
					o.seen.embed.every(
						(r) => r.session && r.pk === null && r.origin === FRAME_ORIGIN,
					),
				"embed calls carry the session, never a key, from the frame's origin",
			);
			// Chat line for the gift, once the chat is back.
			const chatText = await o.page.evaluate(() => document.body.innerText);
			writeFileSync(`${OUT}/success-page-text.txt`, chatText);
			return {
				donation: {
					id: row[0],
					fee_amount: row[6],
					gross_amount_charged: row[1],
					net_amount: row[2],
					cover_fees: row[3],
					status: row[4],
					processor_txn_present: row[5],
				},
				live_gift: {
					stream_id: gift[0],
					amount_display: gift[1],
					show_name: gift[2],
					message: gift[3],
					posted: gift[4],
					error: gift[5],
				},
				room_frame: g,
				embed_calls: o.seen.embed,
				csp_violations: v.length,
			};
		} finally {
			writeFileSync(
				`${OUT}/success-console.json`,
				JSON.stringify(o.seen.console, null, 1),
			);
			writeFileSync(
				`${OUT}/success-ws.json`,
				JSON.stringify(o.seen.ws, null, 1),
			);
			closing.push(o.context);
		}
	},
);

// ---------------------------------------------------- named, on screen
/** What the stage shows: the gift pill over the video, and the chat's gift lines. */
async function stageGifts(o) {
	return o.watch.evaluate(() => ({
		pills: [...document.querySelectorAll('[data-float="gift"]')].map(
			(e) => e.textContent?.trim() ?? "",
		),
		chat: [...document.querySelectorAll("[data-gift]")].map(
			(e) => e.textContent?.trim() ?? "",
		),
	}));
}

/** The chat, opened from the bar if it is not already showing (where it cannot dock it waits to be asked). */
async function openChat(o) {
	const show = o.watch.getByRole("button", { name: "Show chat" });
	if ((await show.count()) > 0) await show.click();
	await o.watch.waitForSelector('[data-testid="live-room-panel"]', {
		timeout: 10_000,
	});
	await o.page.waitForTimeout(300);
}

await scenario(
	"named, on screen: the donor ticks Show my name on screen -> 'Marisol Q. · $25' over the video and in the chat",
	async () => {
		const before = counts();
		const o = await open(browser, "named");
		try {
			const form = await formOf(o);
			const box = form.getByRole("checkbox", {
				name: "Show my name on screen",
			});
			assert.equal(await box.isChecked(), false, "the box starts unticked");
			const notice = await form.getByTestId("live-gift-notice").innerText();
			assert.match(
				notice,
				/show their amount briefly over the video and stay in this stream’s chat/,
			);
			await o.page.screenshot({ path: `${OUT}/named-1-panel.png` });
			const fields = await toCard(o, form, {
				showName: true,
				donor: NAMED_DONOR,
			});
			assert.match(
				await form.getByTestId("live-gift-summary").innerText(),
				/Marisol Q\. · \$25\.00/,
				"the summary shows what will be on screen",
			);
			await fillCard(o, form, fields, SUCCESS);
			await pay(o, form);
			await form.waitForSelector("text=Thank you for your gift!", {
				timeout: 45_000,
			});
			for (let i = 0; i < 40 && gifts(o).length === 0; i++)
				await o.page.waitForTimeout(250);
			let shown = await stageGifts(o);
			for (let i = 0; i < 20 && shown.pills.length === 0; i++) {
				await o.page.waitForTimeout(100);
				shown = await stageGifts(o);
			}
			await o.page.screenshot({ path: `${OUT}/named-2-float.png` });
			assert.deepEqual(
				shown.pills,
				["Marisol Q. · $25"],
				"the pill over the video names the giver with the amount",
			);
			await form.getByRole("button", { name: "Close" }).click();
			await o.page.waitForTimeout(500);
			await openChat(o);
			shown = await stageGifts(o);
			await o.page.screenshot({ path: `${OUT}/named-3-chat.png` });
			assert.ok(
				shown.chat.some((t) => t.includes("Marisol Q. gave $25")),
				`the chat names the giver: ${JSON.stringify(shown.chat)}`,
			);
			const after = counts();
			assert.equal(
				after.donations,
				before.donations + 1,
				"one donation recorded",
			);
			assert.equal(after.gifts, before.gifts + 1, "one live gift recorded");
			const row = sql(
				`select d.id, d.is_anonymous, d.donor_name from donations d where d.church_id='${CHURCH}' order by d.created_at desc limit 1`,
			).split("\t");
			const gift = sql(
				`select show_name, amount_display from streaming_live_gifts where donation_id='${row[0]}'`,
			).split("\t");
			assert.equal(row[1], "f", "not anonymous");
			assert.equal(gift[0], "t", "the gift's row records that it was named");
			const g = gifts(o).find((m) => m.id === `donation-${row[0]}`);
			assert.ok(g, "the room delivered this donation's gift");
			assert.deepEqual(Object.keys(g).sort(), [
				"amount_display",
				"at",
				"id",
				"kind",
				"name",
				"type",
			]);
			assert.equal(g.name, "Marisol Q.");
			assert.equal(g.amount_display, "$25");
			// First name and last initial only: the full last name and the email reach no viewer surface.
			const viewerVisible = [
				...o.seen.ws.map((f) => f.payload),
				await o.page.evaluate(() => document.body.innerText),
				readFileSync(ROOM_LOG, "utf8"),
			].join("\n");
			for (const x of [NAMED_DONOR.last, NAMED_DONOR.email])
				assert.ok(
					!viewerVisible.includes(x),
					`"${x}" never reaches a viewer surface`,
				);
			assert.deepEqual(violations(o), [], "no CSP violations");
			return {
				room_frame: g,
				live_gift: { show_name: gift[0], amount_display: gift[1] },
				stage: shown,
			};
		} finally {
			closing.push(o.context);
		}
	},
);

// ------------------------------------------------------------ anonymous
await scenario(
	"anonymous: the gift floats its amount, never a name; the church records no donor",
	async () => {
		const before = counts();
		const o = await open(browser, "anonymous");
		try {
			const form = await formOf(o);
			// A donor who first asks to be shown, then gives anonymously: the gift must still be nameless.
			await form
				.getByRole("checkbox", { name: "Show my name on screen" })
				.check();
			await form.getByRole("switch", { name: /donate anonymously/i }).click();
			assert.equal(
				await form
					.getByRole("checkbox", { name: "Show my name on screen" })
					.count(),
				0,
				"no name-on-screen choice for an anonymous gift",
			);
			assert.match(
				await form.getByTestId("live-gift-notice").innerText(),
				/without your name/,
			);
			await form.getByRole("switch", { name: /donate anonymously/i }).click();
			assert.equal(
				await form
					.getByRole("checkbox", { name: "Show my name on screen" })
					.isChecked(),
				false,
				"the earlier tick did not survive going anonymous",
			);
			// Back to named and anonymous again, as a donor might: the gift stays nameless.
			const fields = await toCard(o, form, { anonymous: true });
			assert.match(
				await form.getByTestId("live-gift-summary").innerText(),
				/\$25\.00, no name/,
			);
			await fillCard(o, form, fields, SUCCESS);
			await pay(o, form);
			await form.waitForSelector("text=Thank you for your gift!", {
				timeout: 45_000,
			});
			for (let i = 0; i < 40 && gifts(o).length === 0; i++)
				await o.page.waitForTimeout(250);
			let shown = await stageGifts(o);
			for (let i = 0; i < 20 && shown.pills.length === 0; i++) {
				await o.page.waitForTimeout(100);
				shown = await stageGifts(o);
			}
			await o.page.screenshot({ path: `${OUT}/anonymous-1-float.png` });
			assert.deepEqual(shown.pills, ["$25"], "the pill shows the amount alone");
			await form.getByRole("button", { name: "Close" }).click();
			await o.page.waitForTimeout(500);
			await openChat(o);
			shown = await stageGifts(o);
			assert.ok(
				shown.chat.some((t) => t.includes("A gift of $25 was given")),
				JSON.stringify(shown.chat),
			);
			const after = counts();
			assert.equal(
				after.donations,
				before.donations + 1,
				"one donation recorded",
			);
			const row = sql(
				`select d.id, d.is_anonymous, coalesce(d.donor_email,'<null>') from donations d where d.church_id='${CHURCH}' order by d.created_at desc limit 1`,
			).split("\t");
			assert.equal(row[1], "t", "saved as anonymous");
			assert.equal(row[2], "<null>", "no donor email kept");
			const gift = sql(
				`select show_name from streaming_live_gifts where donation_id='${row[0]}'`,
			);
			assert.equal(gift, "f", "the gift was not named");
			const g = gifts(o).find((m) => m.id === `donation-${row[0]}`);
			assert.ok(g, "the room delivered this donation's gift");
			assert.deepEqual(
				Object.keys(g).sort(),
				["amount_display", "at", "id", "kind", "type"],
				"no name in the frame",
			);
			assert.deepEqual(violations(o), [], "no CSP violations");
			return { room_frame: g, stage: shown };
		} finally {
			closing.push(o.context);
		}
	},
);

// ------------------------------------------------------------------ declined
await scenario(
	"declined: the card vendor's published decline trigger -> a calm failure, nothing recorded, nothing floats",
	async () => {
		const before = counts();
		const o = await open(browser, "declined");
		try {
			const form = await formOf(o);
			const fields = await toCard(o, form, {
				amount: DECLINE_AMOUNT,
				coverFees: false,
			});
			const review = await form.evaluate(() => document.body.innerText);
			assert.match(
				review,
				/Total\s*\$201\.00/,
				"the trigger amount is exactly what is charged",
			);
			await fillCard(o, form, fields, DECLINE);
			await pay(o, form);
			await form.waitForSelector("text=/couldn.t process that payment/i", {
				timeout: 45_000,
			});
			await o.page.waitForTimeout(2500);
			await o.page.screenshot({ path: `${OUT}/declined-1.png` });
			const text = await form.evaluate(() => document.body.innerText);
			writeFileSync(`${OUT}/declined-form-text.txt`, text);
			const after = counts();
			assert.equal(after.donations, before.donations, "no donation recorded");
			assert.equal(after.gifts, before.gifts, "no live gift recorded");
			assert.equal(
				after.highlights,
				before.highlights,
				"nothing sent to the room",
			);
			assert.equal(
				gifts(o).filter(
					(m) => !o.seen.ws.slice(0, 1).some((f) => f.payload.includes(m.id)),
				).length,
				0,
				"no new gift frame",
			);
			const confirm = o.seen.embed.find((r) => r.path.endsWith("/confirm"));
			assert.equal(confirm?.status, 402, "confirm answers 402");
			assert.deepEqual(violations(o), [], "no CSP violations");
			assert.doesNotMatch(text, /processor/i, "no processor mentioned");
			assert.deepEqual(
				processorBrandWords(text, { substrings: true }),
				[],
				"no processor named to the donor",
			);
			return {
				confirm_status: confirm?.status,
				shown: text.match(/We couldn.t process[^\n]*/)?.[0] ?? null,
			};
		} finally {
			writeFileSync(
				`${OUT}/declined-console.json`,
				JSON.stringify(o.seen.console, null, 1),
			);
			closing.push(o.context);
		}
	},
);

// ------------------------------------------------- church stops taking gifts at confirm
await scenario(
	"unavailable: the church stops taking gifts between session and confirm -> 503, no charge",
	async () => {
		const before = counts();
		const o = await open(browser, "unavailable");
		let flipped = false;
		try {
			const form = await formOf(o);
			const fields = await toCard(o, form);
			await fillCard(o, form, fields, SUCCESS);
			// Turn the merchant off at the exact moment confirm is sent (the embed session already exists).
			await o.context.route(
				`${API}/v1/embed/sessions/*/confirm`,
				async (route) => {
					if (route.request().method() === "POST" && !flipped) {
						sql(
							`update connect_accounts set charges_enabled=false where church_id='${CHURCH}'`,
						);
						flipped = true;
					}
					await route.continue();
				},
			);
			await pay(o, form);
			for (
				let i = 0;
				i < 120 &&
				!o.seen.embed.some((r) => r.path.endsWith("/confirm") && r.status);
				i++
			)
				await o.page.waitForTimeout(250);
			await o.page.waitForTimeout(2500);
			await o.page.screenshot({ path: `${OUT}/unavailable-1.png` });
			const text = await form.evaluate(() => document.body.innerText);
			writeFileSync(`${OUT}/unavailable-form-text.txt`, text);
			const confirm = o.seen.embed.find((r) => r.path.endsWith("/confirm"));
			assert.equal(confirm?.status, 503, "confirm answers 503");
			const after = counts();
			assert.equal(after.donations, before.donations, "no donation recorded");
			assert.equal(
				after.highlights,
				before.highlights,
				"nothing sent to the room",
			);
			assert.deepEqual(violations(o), [], "no CSP violations");
			return { embed_calls: o.seen.embed, shown: text.slice(0, 400) };
		} finally {
			if (flipped)
				sql(
					`update connect_accounts set charges_enabled=true where church_id='${CHURCH}'`,
				);
			writeFileSync(
				`${OUT}/unavailable-console.json`,
				JSON.stringify(o.seen.console, null, 1),
			);
			closing.push(o.context);
		}
	},
);

// ------------------------------------------------------------- expired at open
await scenario(
	"expired at open: a session past its time -> 410, the frame says the session ended",
	async () => {
		const o = await open(browser, "expired-open", {
			fakeSession: mintSession(-5),
		});
		try {
			// The frame reports the session ended; the panel takes the frame down and says so itself.
			await o.page.waitForSelector('[data-testid="give-panel"]', {
				timeout: 20_000,
			});
			await o.page
				.getByText("This giving session has ended.")
				.waitFor({ timeout: 20_000 });
			await o.page.waitForTimeout(500);
			await o.page.screenshot({ path: `${OUT}/expired-open-1.png` });
			assert.equal(
				await o.page.getByRole("button", { name: "Start again" }).count(),
				1,
				"the panel offers to start again",
			);
			assert.equal(
				await o.page.locator('[data-testid="give-frame"]').count(),
				0,
				"the frame is gone",
			);
			const cfg = o.seen.embed.find((r) => r.path === "/v1/embed/config");
			assert.equal(cfg?.status, 410, "config answers 410");
			const panel = await o.page.getByTestId("give-panel").innerText();
			writeFileSync(`${OUT}/expired-open-panel.txt`, panel);
			assert.deepEqual(violations(o), [], "no CSP violations");
			return { config_status: cfg?.status, panel: panel.slice(0, 300) };
		} finally {
			closing.push(o.context);
		}
	},
);

// ---------------------------------------------------------- expired at payment
await scenario(
	"expired at payment: the session ends while the donor types -> 410, no charge",
	async () => {
		const before = counts();
		const o = await open(browser, "expired-pay", {
			fakeSession: mintSession(40),
		});
		const t0 = Date.now();
		try {
			const form = await formOf(o);
			const fields = await toCard(o, form);
			await fillCard(o, form, fields, SUCCESS);
			const wait = 42_000 - (Date.now() - t0);
			if (wait > 0) await o.page.waitForTimeout(wait);
			await pay(o, form);
			for (
				let i = 0;
				i < 120 && !o.seen.embed.some((r) => r.status === 410);
				i++
			)
				await o.page.waitForTimeout(250);
			await o.page.waitForTimeout(2500);
			await o.page.screenshot({ path: `${OUT}/expired-pay-1.png` });
			const text = await form.evaluate(() => document.body.innerText);
			writeFileSync(`${OUT}/expired-pay-form-text.txt`, text);
			const gone = o.seen.embed.find((r) => r.status === 410);
			assert.ok(gone, "an embed call answered 410");
			const after = counts();
			assert.equal(after.donations, before.donations, "no donation recorded");
			assert.equal(
				after.highlights,
				before.highlights,
				"nothing sent to the room",
			);
			assert.deepEqual(violations(o), [], "no CSP violations");
			return {
				first_410: gone,
				embed_calls: o.seen.embed,
				shown: text.slice(0, 400),
			};
		} finally {
			closing.push(o.context);
		}
	},
);

// ------------------------------------------- a payment error where the donor is: 320 px and 560x315
for (const [tag, embed] of [
	["320", { width: 304, height: 171 }],
	["560x315", { width: 560, height: 315 }],
]) {
	await scenario(
		`error beside Pay (${tag}): a declined card is said next to Pay, in view, as an alert; reCAPTCHA's badge is hidden and Pay is clear`,
		async () => {
			const o = await open(browser, `error-${tag}`, {
				embed,
				viewport: { width: tag === "320" ? 320 : 640, height: 560 },
			});
			try {
				const form = await formOf(o);
				const fields = await toCard(o, form, {
					amount: DECLINE_AMOUNT,
					coverFees: false,
				});
				await fillCard(o, form, fields, DECLINE);
				await form
					.getByRole("button", { name: "Pay" })
					.scrollIntoViewIfNeeded();
				const before = await payLayout(form);
				await o.page.screenshot({ path: `${OUT}/error-${tag}-1-at-pay.png` });
				// The badge is there (reCAPTCHA ran) but hidden, Google's notice is shown, and Pay's right end is Pay.
				assert.ok(before.badge, "reCAPTCHA's badge exists in the frame");
				assert.equal(
					before.badge.visibility,
					"hidden",
					"reCAPTCHA's badge is hidden",
				);
				assert.ok(
					before.notice?.text.startsWith("This site is protected by reCAPTCHA"),
					"Google's notice is shown",
				);
				assert.ok(
					before.payRightEndIsPay,
					"nothing covers the right end of Pay",
				);
				await pay(o, form);
				await form.waitForSelector('[role="alert"]', { timeout: 45_000 });
				await o.page.waitForTimeout(800);
				const after = await payLayout(form);
				await o.page.screenshot({ path: `${OUT}/error-${tag}-2-declined.png` });
				writeFileSync(
					`${OUT}/error-${tag}-layout.json`,
					JSON.stringify({ before, after }, null, 1),
				);
				assert.match(
					after.alertText ?? "",
					/couldn.t process that payment/i,
					"the decline is said",
				);
				assert.equal(
					after.alerts,
					1,
					"said once (an alert, so it is announced)",
				);
				assert.ok(after.alertIsAfterPay, "after Pay in the form");
				assert.ok(
					after.alert.top >= after.pay.bottom - 1,
					"below the Pay button",
				);
				const inView = (b) => b.top >= 0 && b.bottom <= after.viewport.height;
				assert.ok(
					inView(after.alertWords),
					`its words are all in view (${JSON.stringify(after.alertWords)} in ${after.viewport.height})`,
				);
				const room =
					after.viewport.height -
					(after.alert.bottom - after.alert.top) -
					(after.pay.bottom - after.pay.top) -
					24;
				// Where the frame has room for both, Pay stays in view for a retry; in the 304x171 embed (a
				// 122 px frame) the message alone fills it, and Pay is just above.
				if (room >= 0)
					assert.ok(
						inView(after.pay) && inView(after.alert),
						"Pay and the whole message in view together",
					);
				else
					assert.ok(
						after.pay.bottom <= after.alert.top + 1 && after.pay.bottom > -120,
						"Pay just above the message",
					);
				assert.deepEqual(violations(o), [], "no CSP violations");
				return {
					frame_viewport: after.viewport,
					pay: after.pay,
					alert: after.alert,
					badge: after.badge,
					notice_rect: after.notice?.rect,
				};
			} finally {
				writeFileSync(
					`${OUT}/error-${tag}-console.json`,
					JSON.stringify(o.seen.console, null, 1),
				);
				closing.push(o.context);
			}
		},
	);
}

// ----------------------------------------------------------------- the card fields in both themes
for (const theme of ["dark", "light"]) {
	await scenario(
		`card fields (${theme}): the processor's number and CVV fields read as the form's own inputs, no white box`,
		async () => {
			// Embedded with the church's chosen theme (?theme=), the way a church sets it.
			const o = await open(browser, `fields-${theme}`, {
				colorScheme: theme,
				embed: { width: 960, height: 640 },
				viewport: { width: 1000, height: 720 },
			});
			try {
				const form = await formOf(o);
				const fields = await toCard(o, form);
				await form
					.locator("#fst-payments-card-name")
					.fill(`${DONOR.first} ${DONOR.last}`);
				await fields.num
					.locator("input")
					.first()
					.pressSequentially("4111", { delay: 30 });
				await o.page.waitForTimeout(500);
				const frameEl = await o.watch.$('[data-testid="give-frame"]');
				const frameBox = await frameEl.boundingBox();
				const box = async (sel) => {
					const b = await form.locator(sel).boundingBox();
					return b;
				};
				const numBox = await box("#fst-payments-card-number");
				const nameBox = await box("#fst-payments-card-name");
				await o.page.screenshot({ path: `${OUT}/fields-${theme}.png` });
				await o.page.screenshot({
					path: `${OUT}/fields-${theme}-closeup.png`,
					clip: {
						x: frameBox.x,
						y: nameBox.y - 30,
						width: frameBox.width,
						height: numBox.y + numBox.height - nameBox.y + 140,
					},
				});
				// Inside the number field (clear of its border and text) vs inside the name input (an ordinary input).
				const inner = (b) => ({
					x: b.x + b.width * 0.6,
					y: b.y + b.height * 0.25,
					width: b.width * 0.35,
					height: b.height * 0.5,
				});
				const numColour = await meanColour(
					browser,
					await o.page.screenshot({ clip: inner(numBox) }),
				);
				const nameColour = await meanColour(
					browser,
					await o.page.screenshot({ clip: inner(nameBox) }),
				);
				const schemes = await form.evaluate(() => ({
					page: getComputedStyle(document.documentElement).colorScheme,
					numberFrame: getComputedStyle(
						document.querySelector("#fst-payments-card-number iframe"),
					).colorScheme,
					cvvFrame: getComputedStyle(
						document.querySelector("#fst-payments-card-cvv iframe"),
					).colorScheme,
				}));
				const lNum = luminance(numColour);
				const lName = luminance(nameColour);
				writeFileSync(
					`${OUT}/fields-${theme}.json`,
					JSON.stringify(
						{ numColour, nameColour, lNum, lName, schemes },
						null,
						1,
					),
				);
				if (theme === "dark")
					assert.ok(
						lNum < 80,
						`the number field is dark, not a white box (luminance ${lNum})`,
					);
				else
					assert.ok(
						lNum > 200,
						`the number field is light (luminance ${lNum})`,
					);
				assert.ok(
					Math.abs(lNum - lName) <= 20,
					`the number field matches the name input (${lNum} vs ${lName})`,
				);
				assert.equal(schemes.numberFrame, "light");
				assert.equal(schemes.cvvFrame, "light");
				assert.deepEqual(violations(o), [], "no CSP violations");
				return {
					theme,
					number_field: numColour,
					name_input: nameColour,
					schemes,
				};
			} finally {
				closing.push(o.context);
			}
		},
	);
}

// --------------------------------------------------------- bank linking (Plaid) inside the frame
await scenario(
	"plaid: Bank account -> Plaid Link opens and draws over the whole give frame (Plaid sandbox), no violations, and a linked account is charged",
	async () => {
		const before = counts();
		const o = await open(browser, "plaid", {
			viewport: { width: 1280, height: 860 },
		});
		try {
			const form = await formOf(o);
			await toReview(o, form, { method: "Bank Account (ACH)" });
			await o.page.screenshot({ path: `${OUT}/plaid-1-bank-step.png` });
			await form.getByRole("button", { name: "Pay with bank account" }).click();
			// Link's own frame, inside the give frame.
			let plaid = null;
			for (let i = 0; i < 100 && !plaid; i++) {
				plaid = o.page
					.frames()
					.find(
						(f) =>
							f
								.url()
								.startsWith("https://cdn.plaid.com/link/v2/stable/link.html") &&
							f.parentFrame()?.url().startsWith(`${FRAME_ORIGIN}/`),
					);
				if (!plaid) await o.page.waitForTimeout(200);
			}
			assert.ok(plaid, "Plaid Link's frame is inside the give frame");
			// It draws: text and a button in Link's own UI.
			await plaid.waitForFunction(
				() =>
					document.body &&
					document.body.innerText.trim().length > 20 &&
					document.querySelector("button"),
				null,
				{ timeout: 30_000 },
			);
			await o.page.waitForTimeout(1500);
			await o.page.screenshot({ path: `${OUT}/plaid-2-link-open.png` });
			const linkText = (
				await plaid.evaluate(() => document.body.innerText)
			).slice(0, 400);
			const style = await form.evaluate(() => {
				const s = document.querySelector(
					"script[src='https://cdn.plaid.com/link/v2/stable/link-initialize.js']",
				);
				const plaidStyle = document.getElementById("plaid-link-stylesheet");
				return {
					scriptHasNonce: Boolean(s?.nonce),
					plaidStyle: plaidStyle
						? {
								nonce: Boolean(plaidStyle.nonce),
								chars: (plaidStyle.textContent ?? "").length,
							}
						: null,
					rootId: document.documentElement.id,
					styles: [...document.querySelectorAll("style")].map((x) => ({
						id: x.id || null,
						nonce: Boolean(x.nonce),
						chars: (x.textContent ?? "").length,
					})),
				};
			});
			const frameEl = await form.$(
				"iframe[src^='https://cdn.plaid.com/link/v2/stable/link.html']",
			);
			const frameStyle = await frameEl.evaluate((f) => {
				const b = f.getBoundingClientRect();
				return {
					display: getComputedStyle(f).display,
					position: getComputedStyle(f).position,
					top: b.top,
					left: b.left,
					w: b.width,
					h: b.height,
					viewport: { w: innerWidth, h: innerHeight },
				};
			});
			writeFileSync(
				`${OUT}/plaid.json`,
				JSON.stringify({ linkText, style, frameStyle }, null, 1),
			);
			// Plaid's stylesheet probe ran (and was allowed: no violation below); its Link stylesheet, when it
			// writes one, carries the nonce.
			if (style.plaidStyle)
				assert.ok(
					style.plaidStyle.nonce,
					"Plaid's Link stylesheet carries the nonce",
				);
			assert.ok(frameStyle.display !== "none", "Link's frame is shown");
			// Plaid's stylesheet makes Link cover the whole give frame (refused, Link drew offset and cut off).
			assert.ok(
				Math.abs(frameStyle.top) <= 1 &&
					Math.abs(frameStyle.left) <= 1 &&
					Math.abs(frameStyle.w - frameStyle.viewport.w) <= 1 &&
					Math.abs(frameStyle.h - frameStyle.viewport.h) <= 1,
				`Link covers the give frame (${JSON.stringify(frameStyle)})`,
			);
			assert.deepEqual(
				violations(o),
				[],
				"no CSP violations (Plaid's style included)",
			);
			// Try the sandbox institution flow (Plaid's published sandbox credentials). Report how far it got.
			// Then Plaid's sandbox institution with its published sandbox login, to a gift charged on the
			// processor's sandbox from the account Plaid returns.
			const reached = await plaidSandboxFlow(o, plaid, form);
			writeFileSync(`${OUT}/plaid-flow.json`, JSON.stringify(reached, null, 1));
			assert.ok(
				reached.steps.includes("thank-you"),
				`Plaid's sandbox flow reached the thank-you (${JSON.stringify(reached)})`,
			);
			assert.equal(
				counts().donations,
				before.donations + 1,
				"one donation recorded",
			);
			const row = sql(
				`select payment_method_type, status, (processor_transaction_id is not null) from donations where church_id='${CHURCH}' order by created_at desc limit 1`,
			).split("\t");
			assert.deepEqual(
				row,
				["ach", "succeeded", "t"],
				"charged as a bank payment from the linked account",
			);
			assert.deepEqual(
				violations(o),
				[],
				"no CSP violations through the whole bank-link flow",
			);
			return {
				link_text_head: linkText.slice(0, 160),
				style,
				frameStyle,
				sandbox_flow: reached,
			};
		} finally {
			writeFileSync(
				`${OUT}/plaid-console.json`,
				JSON.stringify(o.seen.console, null, 1),
			);
			closing.push(o.context);
		}
	},
);

/** Plaid's sandbox flow, as far as it goes: institution, user_good/pass_good, an account, done. */
async function plaidSandboxFlow(o, linkFrame, form) {
	let plaid = linkFrame;
	const steps = [];
	const shot = async (n) =>
		o.page.screenshot({ path: `${OUT}/plaid-flow-${n}.png` });
	const clickText = async (re, timeout = 15_000) => {
		const b = plaid.getByRole("button", { name: re }).first();
		await b.waitFor({ timeout });
		await b.click();
	};
	try {
		// Plaid may move between its own frames; always look for the current visible one.
		const current = () =>
			o.page
				.frames()
				.find(
					(f) =>
						/^https:\/\/cdn\.plaid\.com\/link\/v2\/stable\/link(-open)?\.html/.test(
							f.url(),
						) && !f.isDetached(),
				) ?? plaid;
		plaid = current();
		await clickText(/^(continue|get started)$/i, 5000).catch(() => {});
		const phoneSkip = plaid
			.getByRole("button", { name: /without phone/i })
			.first();
		if (await phoneSkip.count()) await phoneSkip.click();
		steps.push("intro");
		const search = plaid.getByPlaceholder(/search/i).first();
		await search.waitFor({ timeout: 20_000 });
		await search.fill("First Platypus Bank");
		await o.page.waitForTimeout(2000);
		await shot("1-search");
		await plaid
			.getByText(/First Platypus Bank/)
			.first()
			.click();
		await o.page.waitForTimeout(2000);
		// Sandbox lists "associated institutions": the plain one (no OAuth).
		const plain = plaid
			.getByRole("button", { name: /^First Platypus Bank$/ })
			.last();
		if (await plain.count()) await plain.click();
		else
			await plaid
				.getByText("First Platypus Bank", { exact: true })
				.last()
				.click();
		steps.push("institution");
		await o.page.waitForTimeout(2500);
		await clickText(/^continue( to login)?$/i, 5000).catch(() => {});
		const password = plaid.locator("input[type=password]").first();
		await password.waitFor({ timeout: 20_000 });
		await plaid
			.locator(
				"input:not([type=password]):not([type=hidden]):not([type=checkbox])",
			)
			.first()
			.fill("user_good");
		await password.fill("pass_good");
		await shot("2-credentials");
		await clickText(/^(submit|continue|log in|sign in)$/i);
		steps.push("credentials");
		await o.page.waitForTimeout(4000);
		await shot("3-after-login");
		// Whatever Link asks next in sandbox (accounts, consent, success): pick Plaid Checking, press on.
		for (let i = 0; i < 10; i++) {
			if (o.seen.embed.some((r) => r.path.endsWith("/confirm"))) break;
			if (await form.getByText("Thank you for your gift!").count()) break;
			plaid = current();
			const checking = plaid.getByText(/Plaid Checking/i).first();
			if (await checking.count().catch(() => 0))
				await checking.click().catch(() => {});
			const next = plaid
				.getByRole("button", {
					name: /^(continue|confirm|allow|done|submit|connect account information)$/i,
				})
				.first();
			if (await next.count().catch(() => 0)) {
				await next.click().catch(() => {});
				steps.push(`pressed ${i}`);
			}
			await o.page.waitForTimeout(2500);
		}
		await form.waitForSelector("text=Thank you for your gift!", {
			timeout: 45_000,
		});
		steps.push("thank-you");
		await o.page.waitForTimeout(1500);
		await shot("4-thanks");
		const text = await form.evaluate(() => document.body.innerText);
		return { steps, form_text_head: text.slice(0, 400) };
	} catch (e) {
		await shot("zz-stopped").catch(() => {});
		return { steps, stopped: String(e).slice(0, 300) };
	}
}

// ---------------------------------------------------- a bank account typed by hand (no Plaid)
await scenario(
	"manual bank account: the donor opts out of Plaid, types the sandbox routing/account, and the gift is charged",
	async () => {
		const before = counts();
		const o = await open(browser, "manual-ach", {
			viewport: { width: 1280, height: 860 },
		});
		try {
			const form = await formOf(o);
			await toReview(o, form, { method: "Bank Account (ACH)" });
			await form
				.getByText("Enter your bank information manually instead")
				.click();
			await form.getByLabel("Routing number").fill(ACH_OK.routing);
			await form
				.getByLabel("Account number", { exact: true })
				.fill(ACH_OK.account);
			await form.getByLabel("Confirm account number").fill(ACH_OK.account);
			await o.page.screenshot({ path: `${OUT}/manual-ach-1-form.png` });
			const holder = await form.getByLabel("Account holder name").inputValue();
			await form
				.getByRole("button", { name: "Donate with this bank account" })
				.click();
			await form.waitForSelector("text=Thank you for your gift!", {
				timeout: 60_000,
			});
			await o.page.waitForTimeout(700);
			await o.page.screenshot({ path: `${OUT}/manual-ach-2-thanks.png` });
			const after = counts();
			assert.equal(
				after.donations,
				before.donations + 1,
				"one donation recorded",
			);
			const row = sql(
				`select d.id, d.payment_method_type, d.status, (d.processor_transaction_id is not null), d.gross_amount, coalesce(d.payment_method_last4,'') from donations d where d.church_id='${CHURCH}' order by d.created_at desc limit 1`,
			).split("\t");
			assert.equal(row[1], "ach", "charged as a bank (ACH) payment");
			assert.equal(row[3], "t", "the processor's transaction is recorded");
			assert.equal(row[5], "3210", "only the last four digits are kept");
			const allText = sql(
				`select row_to_json(d)::text from donations d where d.id='${row[0]}'`,
			);
			assert.ok(
				!allText.includes(ACH_OK.account),
				"the full account number is not stored",
			);
			const confirm = o.seen.embed.find((r) => r.path.endsWith("/confirm"));
			assert.equal(confirm?.status, 200, "confirm answers 200");
			assert.deepEqual(violations(o), [], "no CSP violations");
			return {
				holder_prefilled: holder,
				donation: {
					id: row[0],
					method: row[1],
					status: row[2],
					processor_txn_present: row[3],
					gross: row[4],
					last4: row[5],
				},
			};
		} finally {
			writeFileSync(
				`${OUT}/manual-ach-console.json`,
				JSON.stringify(o.seen.console, null, 1),
			);
			closing.push(o.context);
		}
	},
);

await browser.close();
churchSite.close();
writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
