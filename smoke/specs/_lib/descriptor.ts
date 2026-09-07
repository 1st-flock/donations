/**
 * Sandbox descriptor reader.
 *
 * `scripts/seed-test-tenant.sh local` boots the main-api orchestrator
 * which writes a JSON descriptor to ${SANDBOX_DESCRIPTOR_PATH} containing
 * the API URL, the seed publishable_key + secret_key + signing_secret,
 * the fund_id and webhook_sink_path the specs need to drive a flow.
 *
 * Shape mirrors `tests/integration/sandbox/_orchestrator.py::Sandbox.to_json()`.
 */
import { readFileSync, existsSync } from "node:fs";

export interface SandboxDescriptor {
  base_url: string;
  publishable_key: string;
  secret_key: string;
  signing_secret: string;
  webhook_sink_url: string;
  webhook_sink_path: string;
  organization_id: string;
  fund_id: string;
  merchant_account_id: string;
  processor_api_base_url: string;
  processor_tokenization_key: string;
  plaid_client_id: string;
  plaid_secret: string;
  plaid_env: string;
}

/** Where the orchestrator writes its descriptor. Defaults match the
 *  default in scripts/seed-test-tenant.sh. */
export function descriptorPath(): string {
  return process.env["SANDBOX_DESCRIPTOR_PATH"] ?? "/tmp/donations-smoke-sandbox.json";
}

/** Synchronously load the descriptor written by the orchestrator. */
export function loadDescriptor(): SandboxDescriptor {
  const path = descriptorPath();
  if (!existsSync(path)) {
    throw new Error(
      `[smoke] Sandbox descriptor not found at ${path}. ` +
        `Did scripts/seed-test-tenant.sh succeed? Check ` +
        `/tmp/donations-smoke-orchestrator.log for boot errors.`,
    );
  }
  const raw = readFileSync(path, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `[smoke] Descriptor at ${path} is not valid JSON: ${(err as Error).message}`,
    );
  }
  // Lenient validation — the orchestrator might add fields over time.
  const sb = parsed as Record<string, unknown>;
  for (const key of [
    "base_url",
    "publishable_key",
    "secret_key",
    "signing_secret",
    "fund_id",
  ] as const) {
    if (typeof sb[key] !== "string" || !(sb[key] as string)) {
      throw new Error(
        `[smoke] Descriptor at ${path} missing required field ${JSON.stringify(key)}.`,
      );
    }
  }
  return parsed as SandboxDescriptor;
}
