/**
 * Playwright globalTeardown — runs ONCE after all specs complete (or fail).
 *
 * Drives scripts/teardown-test-tenant.sh which SIGTERMs the orchestrator
 * and removes the descriptor. Best-effort: we never want a teardown error
 * to mask a spec failure, so failures here log + return.
 */
import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

import { stopPreviewServer } from "./preview-server";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SCRIPTS_DIR = join(__dirname, "..", "..", "scripts");

export default async function globalTeardown(): Promise<void> {
  // Preview server first so any in-flight Playwright fetches drop cleanly.
  try {
    await stopPreviewServer();
  } catch (err) {
    console.warn(`[smoke] preview server stop failed: ${(err as Error).message}`);
  }

  const script = join(SCRIPTS_DIR, "teardown-test-tenant.sh");
  if (!existsSync(script)) {
    console.warn(`[smoke] teardown script missing at ${script}; skipping`);
    return;
  }
  await new Promise<void>((resolve) => {
    const proc = spawn("bash", [script], {
      stdio: "inherit",
      env: process.env,
    });
    proc.on("exit", () => resolve());
    proc.on("error", (err) => {
      console.warn(
        `[smoke] teardown-test-tenant.sh failed: ${(err as Error).message}`,
      );
      resolve();
    });
  });
}
