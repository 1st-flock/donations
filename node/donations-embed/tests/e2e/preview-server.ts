/**
 * Preview HTTP server for the Playwright e2e suite.
 *
 * Why a custom server (rather than `vite preview`)?
 *   1. The e2e tests load the IIFE bundle directly via `<script src>` to
 *      mirror how a real host page would consume the embed (`<script src=
 *      "https://embed.1stflock.com/v1/embed.js"></script>`). Vite's preview
 *      adds an HMR shim that interferes with `customElements.define()`.
 *   2. We need to serve dynamic per-scenario HTML pages whose query string
 *      controls the `<flock-donate>` attributes; rather than committing 12
 *      static HTML files, the server reads `?mode=…&theme=…` and emits the
 *      element with the correct attributes.
 *   3. We need to intercept the four backend endpoints
 *      (`/v1/embed/{config,funds,sessions}`) so the embed renders end-to-end
 *      without a live API. Failure-state tests can flip a query flag to make
 *      the server respond with 402/429/503/etc. instead.
 *
 * The server reuses the production `dist/` artifacts so any drift between
 * local dev and the IIFE bundle gets caught in e2e tests.
 *
 * NOTE: This server stays in-process with the Playwright runner — we boot it
 * once per test run via the `webServer` field in `playwright.config.ts`. It
 * binds to `localhost:5173` (Vite default) so the existing devs' muscle
 * memory works.
 */

import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");
const DIST_DIR = join(ROOT, "dist");
const FIXTURES_DIR = join(__dirname, "fixtures");

const DEFAULT_PORT = 5173;

// ---------------------------------------------------------------------------
// Mock backend payloads (mirror the openapi.yaml shapes)
// ---------------------------------------------------------------------------

const MOCK_CONFIG = {
	organization: {
		id: "org_test_demo",
		name: "Demo Church",
		logo_url: null,
	},
	theme: {},
	suggested_amounts_cents: [1000, 2500, 10000, 50000],
	frequencies: ["one_time", "weekly", "monthly", "annual"],
	funds: [
		{ id: "general", name: "General Fund", is_default: true },
		{ id: "missions", name: "Missions", is_default: false },
		{ id: "building", name: "Building Fund", is_default: false },
	],
	rates: {
		card_pct: 2.9,
		card_fixed_cents: 30,
		ach_pct: 0.8,
		ach_fixed_cents: 5,
		ach_cap_cents: 500,
	},
	card_tokenization_public_key: "pk_test_card_tokenization_demo",
	tax: { ein: "12-3456789", deductible: true },
};

const MOCK_FUNDS = [
	{ id: "general", name: "General Fund", is_default: true },
	{ id: "missions", name: "Missions", is_default: false },
	{ id: "building", name: "Building Fund", is_default: false },
];

const MOCK_SESSION = {
	session_id: "sess_test_demo_1234",
	expires_at: new Date(Date.now() + 1000 * 60 * 30).toISOString(),
	card_tokenization_public_key: "pk_test_card_tokenization_demo",
	bank_link_token: "link-sandbox-demo-token",
};

const MOCK_CONFIRM_SUCCESS = {
	confirmation_id: "conf_test_demo_5678",
	donation_id: "don_test_demo_9012",
	base_amount_cents: 2500,
	fee_cents: 100,
	amount_charged_cents: 2600,
	payment_method: { type: "card", last4: "4242", brand: "visa" },
};

// ---------------------------------------------------------------------------
// Mode helpers — failure-state simulations toggled per request via headers
// ---------------------------------------------------------------------------

/**
 * Mock-mode header controls let an individual test override the default
 * 200-OK responses without bouncing the server. The Playwright fixture sets
 * `X-Mock-Mode: <name>` on all requests via a request interceptor — the
 * preview server reads that header and returns the matching error shape.
 */
type MockMode =
	| "ok"
	| "config_network_error"
	| "session_429"
	| "session_503"
	| "confirm_402"
	| "bank_link_failure";

function readMockMode(req: {
	headers: Record<string, string | string[] | undefined>;
}): MockMode {
	const raw = req.headers["x-mock-mode"];
	const v = Array.isArray(raw) ? raw[0] : raw;
	if (v === "config_network_error") return "config_network_error";
	if (v === "session_429") return "session_429";
	if (v === "session_503") return "session_503";
	if (v === "confirm_402") return "confirm_402";
	if (v === "bank_link_failure") return "bank_link_failure";
	return "ok";
}

// ---------------------------------------------------------------------------
// Static helpers
// ---------------------------------------------------------------------------

const MIME_TYPES: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".mjs": "application/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".map": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".ico": "image/x-icon",
};

async function fileExists(path: string): Promise<boolean> {
	try {
		const s = await stat(path);
		return s.isFile();
	} catch {
		return false;
	}
}

async function serveFile(
	path: string,
): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
	if (!(await fileExists(path))) {
		return {
			status: 404,
			body: Buffer.from("not found"),
			headers: { "content-type": "text/plain" },
		};
	}
	const body = await readFile(path);
	const ext = extname(path).toLowerCase();
	return {
		status: 200,
		body,
		headers: {
			"content-type": MIME_TYPES[ext] ?? "application/octet-stream",
			"cache-control": "no-store",
		},
	};
}

// ---------------------------------------------------------------------------
// Scenario page — generates an HTML page based on query parameters
// ---------------------------------------------------------------------------

interface ScenarioParams {
	mode: "inline" | "modal" | "drawer";
	theme: "modern" | "classic" | "minimal" | "auto";
	publishableKey: string;
	mockMode: MockMode;
	noAnalytics: boolean;
}

function parseScenarioParams(url: URL): ScenarioParams {
	const mode = (url.searchParams.get("mode") ??
		"inline") as ScenarioParams["mode"];
	const theme = (url.searchParams.get("theme") ??
		"modern") as ScenarioParams["theme"];
	const publishableKey =
		url.searchParams.get("pk") ?? "pk_test_demo_publishable_key";
	const mockMode = (url.searchParams.get("mockMode") ?? "ok") as MockMode;
	const noAnalytics = url.searchParams.get("noAnalytics") === "1";
	return { mode, theme, publishableKey, mockMode, noAnalytics };
}

function renderScenarioPage(params: ScenarioParams): string {
	const noAnalyticsAttr = params.noAnalytics ? " data-no-analytics" : "";
	return `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1" />
		<title>flock-donate e2e — ${params.mode} / ${params.theme}</title>
		<style>
			html, body { margin: 0; padding: 0; font-family: system-ui, -apple-system, sans-serif; background: #f5f5f0; min-height: 100vh; }
			main { max-width: 720px; margin: 32px auto; padding: 24px; background: #ffffff; border-radius: 16px; }
			h1 { margin: 0 0 16px; font-size: 18px; color: #0f172a; }
			[data-test-id="scenario-meta"] { font-size: 13px; color: #475569; margin-bottom: 24px; }
		</style>
	</head>
	<body>
		<main>
			<h1>flock-donate e2e harness</h1>
			<div data-test-id="scenario-meta">mode=${params.mode} theme=${params.theme} mock=${params.mockMode}</div>
			<flock-donate
				publishable-key="${params.publishableKey}"
				mode="${params.mode}"
				theme="${params.theme}"
				${noAnalyticsAttr}
			></flock-donate>
		</main>
		<script>
			// Bridge: collect events fired by the embed so Playwright can read
			// them via window.__flockEvents instead of relying on flaky
			// per-event listeners.
			window.__flockEvents = [];
			for (const t of [
				"flock-donation-opened",
				"flock-donation-step",
				"flock-donation-failed",
				"flock-donation-complete",
				"flock-donation-closed",
			]) {
				window.addEventListener(t, (event) => {
					window.__flockEvents.push({ type: event.type, detail: event.detail });
				});
			}
			// Helpers exposed to Playwright to drive the donor flow without
			// stepping through 8 UI screens (which would be brittle and slow).
			// Failure-state tests use these to seed the provider directly,
			// then trigger the network call that they want to fail.
			window.__flockTest = {
				/** Find the embed element on the page. */
				embed() {
					return document.querySelector("flock-donate");
				},
				/** Find the donation provider (inline or portal-mounted). */
				provider() {
					const inlineProvider =
						document.querySelector("flock-donate")
							?.shadowRoot?.querySelector("flock-donation-provider");
					if (inlineProvider) return inlineProvider;
					const portal = document.querySelector("flock-donate-portal");
					return portal?.querySelector("flock-donation-provider");
				},
				/** Seed donor state through the validated provider setters. */
				seedReady() {
					const provider = this.provider();
					if (!provider) throw new Error("no provider");
					provider.setAmount(2500);
					provider.setFrequency("one-time");
					provider.setFund("general");
					provider.setCoverFees(false);
					provider.setDonor({
						firstName: "Test",
						lastName: "Donor",
						email: "test@example.com",
						phone: null,
						address: null,
					});
					provider.setPaymentMethod("card");
					provider.setCardToken("card_tok_e2e_4242");
					provider.setSessionId("sess_test_demo_1234");
					provider.goToStep(7);
				},
				/** Move directly to confirmation step (after seedReady). */
				gotoConfirmation() {
					const provider = this.provider();
					if (!provider) throw new Error("no provider");
					provider.goToStep(7);
				},
			};
			// Inject the mock-mode header into every fetch so the preview
			// server returns the correct error shape per scenario.
			(function () {
				const _fetch = window.fetch;
				const mockMode = ${JSON.stringify(params.mockMode)};
				window.fetch = function (input, init) {
					const headers = new Headers((init && init.headers) || {});
					headers.set("x-mock-mode", mockMode);
					// Rewrite api.1stflock.com hosts to local /__api so
					// requests stay in-test even if the embed forgot the
					// api-base-url override.
					let url = typeof input === "string" ? input : input.url;
					if (url.startsWith("https://api.1stflock.com")) {
						url = url.replace("https://api.1stflock.com", "/__api");
					}
					return _fetch(url, Object.assign({}, init, { headers }));
				};
			})();
		</script>
		<script src="/dist/index.iife.global.js"></script>
	</body>
</html>`;
}

// ---------------------------------------------------------------------------
// API mock router
// ---------------------------------------------------------------------------

function jsonResponse(
	status: number,
	body: unknown,
	extraHeaders: Record<string, string> = {},
): { status: number; body: Buffer; headers: Record<string, string> } {
	return {
		status,
		body: Buffer.from(JSON.stringify(body)),
		headers: {
			"content-type": "application/json; charset=utf-8",
			...extraHeaders,
		},
	};
}

interface ApiResponse {
	status: number;
	body: Buffer;
	headers: Record<string, string>;
}

function handleApi(
	method: string,
	pathname: string,
	mockMode: MockMode,
): ApiResponse | null {
	if (!pathname.startsWith("/__api/")) return null;
	const apiPath = pathname.slice("/__api".length);

	// ----- /v1/embed/config -------------------------------------------
	if (apiPath === "/v1/embed/config" && method === "GET") {
		if (mockMode === "config_network_error") {
			// Simulate an intermediary returning 502 — mirrors what an
			// upstream timeout looks like on the wire. The embed treats
			// this as `ApiError(status=502)`.
			return jsonResponse(502, {
				error_code: "upstream_unavailable",
				message: "upstream temporarily unavailable",
			});
		}
		return jsonResponse(200, MOCK_CONFIG);
	}
	if (apiPath === "/v1/embed/funds" && method === "GET") {
		return jsonResponse(200, MOCK_FUNDS);
	}

	// ----- /v1/embed/sessions ----------------------------------------
	if (apiPath === "/v1/embed/sessions" && method === "POST") {
		if (mockMode === "session_429") {
			return jsonResponse(
				429,
				{
					error_code: "rate_limited",
					message: "Too many requests",
					retryable: true,
				},
				{ "retry-after": "60" },
			);
		}
		if (mockMode === "session_503") {
			return jsonResponse(503, {
				error_code: "service_unavailable",
				message: "Service unavailable",
				retryable: true,
			});
		}
		return jsonResponse(200, MOCK_SESSION);
	}

	// ----- /v1/embed/sessions/:id/confirm ----------------------------
	if (
		apiPath.startsWith("/v1/embed/sessions/") &&
		apiPath.endsWith("/confirm") &&
		method === "POST"
	) {
		if (mockMode === "confirm_402") {
			return jsonResponse(402, {
				error_code: "card_declined",
				user_message:
					"Your card was declined. Try a different card or use bank transfer.",
				retryable: false,
			});
		}
		return jsonResponse(200, MOCK_CONFIRM_SUCCESS);
	}

	// Anything else inside /__api → 404 (test will surface as a real
	// failure rather than masking it as an OK response).
	return jsonResponse(404, {
		error_code: "not_found",
		message: `no mock for ${method} ${apiPath}`,
	});
}

// ---------------------------------------------------------------------------
// Server bootstrap
// ---------------------------------------------------------------------------

export interface PreviewServerHandle {
	port: number;
	close(): Promise<void>;
}

export async function startPreviewServer(
	port: number = DEFAULT_PORT,
): Promise<PreviewServerHandle> {
	const server = createServer(async (req, res) => {
		const method = (req.method ?? "GET").toUpperCase();
		const url = new URL(req.url ?? "/", `http://localhost:${port}`);
		const pathname = url.pathname;

		try {
			// CORS — allow any origin so an opened HTML file can talk to
			// the API mock. Keeps debugging easy.
			res.setHeader("access-control-allow-origin", "*");
			res.setHeader("access-control-allow-headers", "*");
			if (method === "OPTIONS") {
				res.writeHead(204).end();
				return;
			}

			// API routes (mock backend)
			const mockMode = readMockMode({ headers: req.headers });
			const apiResp = handleApi(method, pathname, mockMode);
			if (apiResp) {
				res.writeHead(apiResp.status, apiResp.headers);
				res.end(apiResp.body);
				return;
			}

			// Scenario page (root + /scenario)
			if (
				pathname === "/" ||
				pathname === "/scenario" ||
				pathname === "/scenario.html"
			) {
				const params = parseScenarioParams(url);
				const html = renderScenarioPage(params);
				res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
				res.end(html);
				return;
			}

			// Static fixtures (rare — mostly the IIFE bundle)
			if (pathname.startsWith("/dist/")) {
				const p = join(DIST_DIR, pathname.slice("/dist/".length));
				const file = await serveFile(p);
				res.writeHead(file.status, file.headers);
				res.end(file.body);
				return;
			}
			if (pathname.startsWith("/fixtures/")) {
				const p = join(FIXTURES_DIR, pathname.slice("/fixtures/".length));
				const file = await serveFile(p);
				res.writeHead(file.status, file.headers);
				res.end(file.body);
				return;
			}

			res.writeHead(404, { "content-type": "text/plain" });
			res.end("not found");
		} catch (err) {
			res.writeHead(500, { "content-type": "text/plain" });
			res.end(
				`server error: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
	});

	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, () => {
			server.removeListener("error", reject);
			resolve();
		});
	});

	return {
		port,
		close: () =>
			new Promise<void>((resolve, reject) => {
				server.close((err) => (err ? reject(err) : resolve()));
			}),
	};
}

// ---------------------------------------------------------------------------
// CLI entrypoint — `node tests/e2e/preview-server.ts` (or via tsx) runs the
// server standalone for manual debugging. The Playwright `webServer` block
// uses `tsx tests/e2e/preview-server.ts`.
// ---------------------------------------------------------------------------

const isMainModule = import.meta.url === `file://${process.argv[1]}`;
if (isMainModule) {
	const port = Number.parseInt(process.env.PORT ?? String(DEFAULT_PORT), 10);
	startPreviewServer(port)
		.then((handle) => {
			// eslint-disable-next-line no-console
			console.log(
				`[preview-server] listening on http://localhost:${handle.port}`,
			);
		})
		.catch((err) => {
			// eslint-disable-next-line no-console
			console.error("[preview-server] failed to start:", err);
			process.exit(1);
		});
}
