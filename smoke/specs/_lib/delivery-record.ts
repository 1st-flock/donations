/**
 * The webhook delivery record main-api writes for a donation.
 *
 * In SMOKE_MODE=local the orchestrator (main-api's
 * tests/integration/sandbox/_orchestrator.py) boots main-api inside this job
 * and seeds the church's webhook endpoint directly in the database, pointing
 * at a local receiver on http://127.0.0.1. main-api's outbound guard refuses
 * to send to that address, as it must: it accepts only a public HTTPS name on
 * a public address (app/core/outbound_guard.py). So no envelope ever reaches
 * the local receiver, and the smoke stops at the delivery record the API
 * writes instead:
 *
 *   - the donation produced a `donation.completed` delivery for this church's
 *     endpoint (the event was queued with this donation in its payload), and
 *   - the sender refused it with the reason the church is shown, and will not
 *     retry it.
 *
 * Delivery over the wire to a public HTTPS address, and refusal at save time
 * of http://127.0.0.1 or a name that resolves inside a private network, are
 * main-api's own tests (tests/unit/isolation/
 * test_giving_webhooks_call_only_public_addresses.py): those go through the
 * Hub's signed-in webhook routes, which this smoke has no session for.
 *
 * The record is read straight from the job's own Postgres with psql (the CI
 * container installs postgresql-client), using the same DB_* settings and
 * defaults the orchestrator uses.
 */
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

export interface DeliveryRecord {
  event_id: string;
  event_type: string;
  failure_reason: string | null;
  next_retry_at: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function psql(sql: string): string {
  const env = process.env;
  return execFileSync(
    "psql",
    [
      "-h",
      env["DB_ENDPOINT"] ?? "localhost",
      "-p",
      env["DB_PORT"] ?? "5433",
      "-U",
      env["DB_USER"] ?? "testuser",
      "-d",
      env["DB_NAME"] ?? "main-api-test",
      "-X",
      "-A",
      "-t",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      sql,
    ],
    {
      encoding: "utf8",
      env: { ...env, PGPASSWORD: env["DB_PASSWORD"] ?? "testpass" },
      timeout: 15_000,
    },
  );
}

/**
 * The church's deliveries of `donationId`'s event. main-api names a settled
 * donation's donation.completed event `evt_` + the first 12 hex digits of the
 * donation id (app/services/finance/embed/sessions.py, after the charge).
 */
export function deliveriesFor(
  organizationId: string,
  donationId: string,
): DeliveryRecord[] {
  // Both come from the seed descriptor / the API's confirm response; refuse
  // anything that is not a UUID before it goes into the SQL text.
  if (!UUID.test(organizationId) || !UUID.test(donationId)) {
    throw new Error(
      `[smoke] not a UUID: organization=${organizationId} donation=${donationId}`,
    );
  }
  const eventId = `evt_${donationId.replace(/-/g, "").slice(0, 12).toLowerCase()}`;
  const out = psql(
    `SELECT coalesce(json_agg(json_build_object(
       'event_id', event_id, 'event_type', event_type,
       'failure_reason', failure_reason, 'next_retry_at', next_retry_at)
       ORDER BY created_at), '[]'::json)
     FROM embed_webhook_deliveries
     WHERE endpoint_id IN (SELECT id FROM embed_webhook_endpoints
                           WHERE organization_id = '${organizationId}')
       AND event_id = '${eventId}'`,
  );
  return JSON.parse(out.trim() || "[]") as DeliveryRecord[];
}

/**
 * Poll until `donation.completed` for `donationId` has a delivery record the
 * sender has refused (its failure reason is set), or throw. In this smoke the
 * only endpoint is the local http receiver, so refusal is the expected end.
 */
export async function waitForDeliveryRecord(
  organizationId: string,
  donationId: string,
  timeoutSeconds: number,
): Promise<DeliveryRecord> {
  const deadline = Date.now() + timeoutSeconds * 1000;
  let seen: DeliveryRecord[] = [];
  while (Date.now() < deadline) {
    seen = deliveriesFor(organizationId, donationId);
    const done = seen.find(
      (d) => d.event_type === "donation.completed" && d.failure_reason,
    );
    if (done) return done;
    await sleep(1000);
  }
  throw new Error(
    `[smoke] Timed out after ${timeoutSeconds}s waiting for a handled ` +
      `donation.completed delivery for donation ${donationId}; saw ` +
      JSON.stringify(seen),
  );
}
