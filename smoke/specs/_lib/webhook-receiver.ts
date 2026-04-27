/**
 * Webhook receiver — wraps the orchestrator's JSONL sink so specs have a
 * promise-based "wait for event_type" API.
 *
 * In SMOKE_MODE=local the orchestrator already runs its own aiohttp sink
 * that appends every inbound POST to a JSONL file. The descriptor's
 * `webhook_sink_path` points at that file. We poll the file rather than
 * spinning a second receiver — this guarantees the spec sees exactly the
 * envelopes the main-api delivery worker actually sent.
 *
 * In SMOKE_MODE=staging this module would spin a fresh http.createServer
 * (TODO when staging seed endpoint exists).
 */
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

export interface WebhookEnvelope {
  /** "Flock-Signature" header value, or empty string. */
  signature: string;
  /** ISO timestamp when the receiver got the POST. */
  timestamp_received: string;
  /** Raw JSON string the delivery worker POSTed. */
  body: string;
  /** Parsed body (pre-parsed for caller convenience). */
  parsed: Record<string, unknown>;
}

function parseEnvelopes(filePath: string): WebhookEnvelope[] {
  if (!existsSync(filePath)) return [];
  const raw = readFileSync(filePath, "utf8");
  const out: WebhookEnvelope[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line);
      let parsed: Record<string, unknown> = {};
      if (typeof rec.body === "string" && rec.body) {
        try {
          parsed = JSON.parse(rec.body);
        } catch {
          /* swallow; spec gets raw body */
        }
      }
      out.push({
        signature: rec.signature ?? rec.signature_lower ?? "",
        timestamp_received: rec.timestamp_received ?? "",
        body: rec.body ?? "",
        parsed,
      });
    } catch {
      // Skip malformed lines.
    }
  }
  return out;
}

/**
 * Poll the sink JSONL until an envelope with the given event_type arrives,
 * or `timeoutSeconds` elapses.
 *
 * Returns the matching envelope. Throws on timeout.
 *
 * @param filePath — descriptor.webhook_sink_path
 * @param eventType — e.g. "donation.completed"
 * @param timeoutSeconds — overall budget; default 60s
 */
export async function waitForEvent(
  filePath: string,
  eventType: string,
  timeoutSeconds = 60,
): Promise<WebhookEnvelope> {
  const deadline = Date.now() + timeoutSeconds * 1000;
  const seenAtStart = parseEnvelopes(filePath).length;
  while (Date.now() < deadline) {
    const all = parseEnvelopes(filePath);
    // Only consider envelopes that arrived AFTER the spec started — the
    // sink JSONL is shared across specs so prior runs may have written
    // donation.completed envelopes already.
    const newOnes = all.slice(seenAtStart);
    for (const env of newOnes) {
      if ((env.parsed as { type?: string }).type === eventType) {
        return env;
      }
    }
    await sleep(1000);
  }
  throw new Error(
    `[smoke] Timed out after ${timeoutSeconds}s waiting for webhook ` +
      `event_type=${JSON.stringify(eventType)} in ${filePath}.`,
  );
}
