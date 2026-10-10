// A LOOPBACK stand-in for streaming-api, for the local give run only.
//
// main-api reaches the live room only through streaming-api (GET /v1/streams/{id},
// GET /v1/streams/{id}/playback?viewer=1, POST /v1/streams/{id}/highlights). This
// answers those in streaming-api's wire format for ONE live broadcast of ONE church,
// mints the viewer's room pass with the room Worker's own signer (scripts/sign.mjs,
// pinned to streaming-api's Go minter by the Worker's contract test), and forwards a
// gift to the REAL room Worker (wrangler dev) signed exactly as streaming-api's
// internal/room client signs it (srv1). Everything it sees is appended to a JSONL log.
//
// Env: PORT, CHURCH_ID, PID (32 hex), STRM_KEY (the bearer main-api must send),
//      ROOM_ORIGIN (http://127.0.0.1:8792), ROOM_DIR (the Worker copy, for .dev.vars + sign.mjs),
//      HLS_DIR (fixtures), LOG (jsonl path). Refuses anything but loopback.

import { appendFileSync, readFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const env = process.env;
const PORT = Number(env.PORT ?? 8790);
const ROOM_ORIGIN = env.ROOM_ORIGIN ?? "http://127.0.0.1:8792";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(ROOM_ORIGIN)) throw new Error("loopback room only");
const { mintRoomToken, newViewerId, signServerRequest } = await import(
	pathToFileURL(join(env.ROOM_DIR, "scripts/sign.mjs")).href
);
const SECRET = /^LIVE_TOKEN_SECRET=(.+)$/m.exec(readFileSync(join(env.ROOM_DIR, ".dev.vars"), "utf8"))[1].trim();
const PID = env.PID;
const CHURCH = env.CHURCH_ID;
const LOG = env.LOG;
let state = "live";

const log = (entry) => appendFileSync(LOG, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);

function stream() {
	return {
		playback_id: PID,
		customer_ref: CHURCH,
		title: "Sunday service",
		tier: "standard_1080p",
		state,
		started_at: new Date(Date.now() - 10 * 60_000).toISOString(),
		viewer_access: {
			visibility: "public",
			has_access_code: false,
			interactions: { chat: true, reactions: true, highlights: true, reaction_floats: true, highlight_display: true },
		},
	};
}

const send = (res, status, body, headers = {}) => {
	res.writeHead(status, { "content-type": "application/json", ...headers });
	res.end(body === undefined ? "" : JSON.stringify(body));
};

const readBody = (req) =>
	new Promise((done) => {
		const chunks = [];
		req.on("data", (c) => chunks.push(c));
		req.on("end", () => done(Buffer.concat(chunks).toString("utf8")));
	});

http
	.createServer(async (req, res) => {
		const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
		const path = url.pathname;
		// HLS fixtures for the player (any origin, like the playback edge).
		if (path.startsWith("/hls/")) {
			const name = path.slice(5);
			if (!/^[a-z0-9.]+$/.test(name)) return send(res, 404, { error: "not_found" });
			try {
				let body = readFileSync(join(env.HLS_DIR, name === "master.m3u8" ? "media.m3u8" : name));
				if (name.endsWith(".m3u8")) {
					body = Buffer.from(
						body.toString("utf8").replace("#EXT-X-PLAYLIST-TYPE:VOD\n", "").replace("#EXT-X-ENDLIST\n", ""),
					);
				}
				res.writeHead(200, {
					"content-type": name.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp4",
					"access-control-allow-origin": "*",
				});
				return res.end(body);
			} catch {
				return send(res, 404, { error: "not_found" });
			}
		}
		// Test control: flip the broadcast's state (loopback only, never on the wire to main-api).
		if (path === "/__control/state" && req.method === "POST") {
			state = (await readBody(req)).trim() || "live";
			log({ control: "state", state });
			return send(res, 200, { state });
		}
		const auth = req.headers.authorization ?? "";
		const body = req.method === "POST" ? await readBody(req) : "";
		log({ method: req.method, path, query: url.search, body: body || undefined, bearer_ok: auth === `Bearer ${env.STRM_KEY}` });
		if (auth !== `Bearer ${env.STRM_KEY}`) return send(res, 401, { error: "unauthorized", detail: "" });

		if (req.method === "GET" && path === "/v1/streams") {
			const want = url.searchParams.get("state");
			const mine = url.searchParams.get("customer_ref") === CHURCH;
			return send(res, 200, { streams: mine && (!want || want === state) ? [stream()] : [] });
		}
		const m = /^\/v1\/streams\/([0-9a-f]{32})(?:\/(playback|highlights))?$/.exec(path);
		if (!m || m[1] !== PID) return send(res, 404, { error: "not_found", detail: "" });
		if (req.method === "GET" && !m[2]) return send(res, 200, stream());
		if (req.method === "GET" && m[2] === "playback") {
			if (state !== "live") return send(res, 409, { error: "not_live", detail: "" });
			const exp = Math.floor(Date.now() / 1000) + 3600;
			const token = mintRoomToken(SECRET, { pid: PID, viewer_id: newViewerId(), role: "viewer", exp });
			const expires_at = new Date(exp * 1000).toISOString();
			return send(res, 200, {
				playback_url: `http://127.0.0.1:${PORT}/hls/master.m3u8`,
				expires_at,
				room: { url: `${ROOM_ORIGIN.replace(/^http/, "ws")}/rooms/${PID}`, token, expires_at },
			});
		}
		if (req.method === "POST" && m[2] === "highlights") {
			let h;
			try {
				h = JSON.parse(body);
			} catch {
				return send(res, 400, { error: "invalid_body", detail: "" });
			}
			// streaming-api's checks (internal/httpx/live_routes.go), then the signed room call.
			if (h.kind !== "gift" || !/^[A-Za-z0-9_.:-]{1,80}$/.test(h.id ?? "")) return send(res, 400, { error: "invalid_highlight" });
			const amount = String(h.amount_display ?? "").trim();
			if (!amount || [...amount].length > 24) return send(res, 400, { error: "invalid_highlight" });
			if (state !== "live" && state !== "starting") return send(res, 409, { error: "not_live", detail: "" });
			// A name only for a giver who chose to be shown: passed on when it is a short string, as
			// streaming-api's giftName does; the room itself decides whether to show it.
			const name = typeof h.name === "string" ? h.name.trim() : "";
			const gift = { id: h.id, kind: "gift", amount_display: amount };
			if (name !== "" && [...name].length <= 80) gift.name = name;
			const out = JSON.stringify(gift);
			const roomPath = `/rooms/${PID}/highlight`;
			const r = await fetch(`${ROOM_ORIGIN}${roomPath}`, {
				method: "POST",
				headers: { "content-type": "application/json", ...signServerRequest(SECRET, { method: "POST", pathname: roomPath, body: out }) },
				body: out,
			});
			const answer = await r.json().catch(() => ({}));
			log({ forwarded: roomPath, sent: JSON.parse(out), room_status: r.status, room_answer: answer });
			return send(res, r.status === 200 ? 200 : r.status === 202 ? 202 : 502, answer);
		}
		return send(res, 404, { error: "not_found", detail: "" });
	})
	.listen(PORT, "127.0.0.1", () => console.log(`stub streaming-api on http://127.0.0.1:${PORT}`));
