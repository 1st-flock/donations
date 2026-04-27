/**
 * Playwright globalSetup — runs ONCE before any spec.
 *
 * Order of operations:
 *   1. Run safety guards (assertNonProductionApiUrl, assertBoundedAmount).
 *   2. Provision a fresh sandbox tenant via scripts/seed-test-tenant.sh.
 *      In SMOKE_MODE=local this boots the orchestrator. In SMOKE_MODE=staging
 *      it would call the (yet-to-be-built) seed endpoint.
 *   3. Read the sandbox descriptor written by the seed script.
 *   4. Boot the local preview server with the freshly minted publishable_key
 *      templated into the donor-page fixture.
 *
 * Errors abort the suite cleanly with exit 1.
 */
import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, unlinkSync } from "node:fs";

import { assertBoundedAmount, assertNonProductionApiUrl } from "./guards";
import { descriptorPath, loadDescriptor } from "./descriptor";
import { startPreviewServer } from "./preview-server";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SCRIPTS_DIR = join(__dirname, "..", "..", "scripts");

async function runSeed(): Promise<void> {
  const mode = (process.env["SMOKE_MODE"] ?? "local").toLowerCase();
  if (mode !== "local" && mode !== "staging") {
    throw new Error(
      `[smoke] SMOKE_MODE=${mode} unsupported; must be "local" or "staging".`,
    );
  }
  const script = join(SCRIPTS_DIR, "seed-test-tenant.sh");
  if (!existsSync(script)) {
    throw new Error(`[smoke] Seed script missing at ${script}`);
  }
  // Drop any stale descriptor so a half-completed prior run can't fool us.
  const desc = descriptorPath();
  if (existsSync(desc)) {
    try {
      unlinkSync(desc);
    } catch {
      /* best-effort */
    }
  }
  console.log(`[smoke] running seed: ${script} ${mode}`);
  await new Promise<void>((resolve, reject) => {
    const proc = spawn("bash", [script, mode], {
      stdio: "inherit",
      env: process.env,
    });
    proc.on("error", reject);
    proc.on("exit", (code) => {
      if (code === 0) resolve();
      else
        reject(
          new Error(
            `[smoke] seed-test-tenant.sh exited ${code}. ` +
              `Check /tmp/donations-smoke-orchestrator.log for details.`,
          ),
        );
    });
  });
}

export default async function globalSetup(): Promise<void> {
  // 1. Guards.
  assertBoundedAmount();
  if ((process.env["SMOKE_MODE"] ?? "local").toLowerCase() === "staging") {
    assertNonProductionApiUrl(process.env["STAGING_API_URL"] ?? "");
  }

  // 2. Seed.
  await runSeed();

  // 3. Wait for the descriptor to be readable + valid.
  const descriptor = loadDescriptor();
  // base_url is checked against the prod-host guard too — the orchestrator
  // should always write `http://127.0.0.1:<port>`.
  assertNonProductionApiUrl(descriptor.base_url);

  // 4. Preview server.
  const previewPort = Number.parseInt(
    process.env["PREVIEW_PORT"] ?? "5174",
    10,
  );
  // The preview server hosts the locally-built donations-embed IIFE
  // bundle at /embed.js — see preview-server.ts for the resolution
  // logic + EMBED_BUNDLE_PATH override. The donor-page fixture's
  // {{embed_bundle_url}} placeholder is replaced with that path inside
  // the preview server, so we don't need to pass it from globalSetup.
  await startPreviewServer(previewPort, {
    publishable_key: descriptor.publishable_key,
    api_base_url: descriptor.base_url,
  });
  console.log(
    `[smoke] preview server up at http://localhost:${previewPort} ` +
      `(api=${descriptor.base_url}, pk=${descriptor.publishable_key.slice(0, 12)}...)`,
  );
}
