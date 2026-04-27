/**
 * Production-safety guards.
 *
 * These run in globalSetup BEFORE any spec is loaded. If any guard trips,
 * the entire suite aborts with exit 1 and a clear message.
 *
 * Rules enforced:
 *   1. Configured API URL contains "staging" or "localhost". A bare
 *      "1stflock.com" or "api.1stflock.com" is a hard fail.
 *   2. SMOKE_AMOUNT_CENTS ≤ 1000 (= $10). Enforced in constants.ts on
 *      module load, but re-asserted here as defense in depth.
 *   3. Any key minted by the suite must be a TEST key. The check fires in
 *      the spec itself (where the response is parsed) — guards.ts cannot
 *      pre-empt key minting, but it CAN ensure the seed configuration only
 *      ever asks for test keys.
 */
import { AMOUNT_CENTS, MAX_ALLOWED_AMOUNT_CENTS } from "./constants";

export class ProductionTargetError extends Error {
  override name = "ProductionTargetError";
}

export class LiveKeyMintedError extends Error {
  override name = "LiveKeyMintedError";
}

/**
 * Validate the API URL is a sandbox/staging/local target. Anything that
 * looks like prod aborts the suite immediately.
 *
 * Accepted:
 *   - http(s)://<anything-with-staging>...
 *   - http://localhost:<port>
 *   - http://127.0.0.1:<port>
 *
 * Rejected:
 *   - Anything else under 1stflock.com (e.g. api.1stflock.com,
 *     hub.1stflock.com).
 */
export function assertNonProductionApiUrl(url: string): void {
  const u = url.toLowerCase().trim();
  if (!u) {
    throw new ProductionTargetError(
      "[smoke] API URL is empty. Set STAGING_API_URL in .env (or run in " +
        "SMOKE_MODE=local).",
    );
  }
  // Localhost/loopback always allowed.
  if (/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/.test(u)) {
    return;
  }
  // Staging is the only allowed remote.
  if (u.includes("staging")) {
    return;
  }
  throw new ProductionTargetError(
    `[smoke] API URL ${JSON.stringify(url)} does not look like a sandbox/staging ` +
      `target. The smoke suite refuses to run against production. ` +
      `Set STAGING_API_URL to a host containing "staging" or use ` +
      `SMOKE_MODE=local.`,
  );
}

/**
 * Re-validate the amount cap. constants.ts already throws on bad values,
 * but importing constants.ts in globalSetup forces the module-load check
 * to run before any spec.
 */
export function assertBoundedAmount(): void {
  if (AMOUNT_CENTS > MAX_ALLOWED_AMOUNT_CENTS) {
    throw new ProductionTargetError(
      `[smoke] SMOKE_AMOUNT_CENTS=${AMOUNT_CENTS} > MAX_ALLOWED_AMOUNT_CENTS=` +
        `${MAX_ALLOWED_AMOUNT_CENTS}. Refusing to run.`,
    );
  }
}

/**
 * Throw LiveKeyMintedError if a key creation response carries a `pk_live_*`
 * or `sk_live_*`. Spec code calls this on every key-mint response.
 */
export function assertTestKey(response: {
  publishable_key?: string;
  secret_key?: string;
}): void {
  const pk = response.publishable_key ?? "";
  const sk = response.secret_key ?? "";
  if (pk.startsWith("pk_live_") || sk.startsWith("sk_live_")) {
    throw new LiveKeyMintedError(
      `[smoke] LIVE key minted by smoke suite — this is a hard error. ` +
        `pk_prefix=${pk.slice(0, 8)}, sk_prefix=${sk.slice(0, 8)}. ` +
        `The smoke must only ever request environment="test" keys.`,
    );
  }
  if (!pk.startsWith("pk_test_") || !sk.startsWith("sk_test_")) {
    throw new LiveKeyMintedError(
      `[smoke] Key prefix does not match expected pk_test_/sk_test_ ` +
        `pattern. Got pk_prefix=${pk.slice(0, 8)}, sk_prefix=${sk.slice(0, 8)}. ` +
        `Refusing to continue.`,
    );
  }
}

