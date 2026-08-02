/**
 * Spec 2 — Phases C + D of the runbook.
 *
 * Drives the donor-side browser flow against the seeded sandbox:
 *
 *   1. Navigate to the preview server's donor page.
 *   2. Wait for <flock-donate> to register and call /v1/embed/config
 *      (proven by the amount-step rendering with suggested-amount pills).
 *   3. Walk amount → frequency → fund → cover-fees → donor → payment.
 *   4. Tokenize the processor canonical sandbox card via the embed's
 *      Collect.js mount.
 *   5. Confirm — server posts to /v1/embed/sessions/:id/confirm,
 *      records a Donation row, fires donation.completed via the
 *      delivery worker.
 *   6. Assert the success-step renders with the right amount.
 *   7. Poll the orchestrator's webhook sink for the donation.completed
 *      envelope; assert it arrives within WEBHOOK_WAIT_SECONDS.
 */
import { test, expect } from "@playwright/test";

import {
  AMOUNT_CENTS,
  DONOR,
  SANDBOX_CARD,
  WEBHOOK_WAIT_SECONDS,
} from "./_lib/constants";
import { loadDescriptor } from "./_lib/descriptor";
import { waitForEvent } from "./_lib/webhook-receiver";

// 60s per spec — the donor flow includes Collect.js tokenization (network
// to secure.nmi.com), one /v1/embed/sessions/:id/confirm call (network to
// the orchestrator + sandbox.nmi.com), and the webhook delivery polling.
test.setTimeout(180_000);

test.describe("Phase C + D — donor walks the embed and gives $5", () => {
  test("end-to-end card donation lands and webhook fires", async ({ page }) => {
    const sb = loadDescriptor();

    // 1. Navigate.
    await page.goto("/", { waitUntil: "domcontentloaded" });

    // 2. Wait for the embed to upgrade + finish /v1/embed/config.
    // The amount step is the first one that renders — its
    // [data-testid="amount-continue"] only appears after config returns.
    const root = page.locator("flock-donate");
    await expect(root).toBeVisible();

    const amountContinue = root.locator(
      '[data-testid="amount-continue"]',
    );
    await expect(amountContinue).toBeVisible({ timeout: 30_000 });

    // 3a. Amount: type the custom amount (in dollars). $5 = 500 cents.
    const dollars = (AMOUNT_CENTS / 100).toFixed(2);
    const customAmountInput = root.locator('input[type="number"]').first();
    await customAmountInput.fill(dollars);
    await amountContinue.click();

    // 3b. Frequency: one-time is the default selection — just click next.
    const freqNext = root.locator('[data-testid="frequency-next"]');
    await expect(freqNext).toBeVisible({ timeout: 10_000 });
    await freqNext.click();

    // (Step 3 in the runbook — start-date — is skipped for one-time, so
    // the router goes straight to fund.)

    // 3c. Fund: pick the first fund in the list.
    const fundList = root.locator('[data-testid="fund-list"]');
    await expect(fundList).toBeVisible({ timeout: 10_000 });
    const firstFundOption = fundList.locator("li").first();
    await firstFundOption.click();
    const fundNext = root.locator('[data-testid="fund-next"]');
    await fundNext.click();

    // 3d. Cover fees — the step may or may not render depending on
    // theme/config. Skip past it gracefully.
    const coverFeesNext = root.locator('[data-testid="cover-fees-next"]');
    if (await coverFeesNext.isVisible({ timeout: 3_000 }).catch(() => false)) {
      await coverFeesNext.click();
    }

    // 3e. Donor info.
    await root.locator('[data-testid="donor-first"]').fill(DONOR.firstName);
    await root.locator('[data-testid="donor-last"]').fill(DONOR.lastName);
    await root.locator('[data-testid="donor-email"]').fill(DONOR.email);
    // phone is optional; fill anyway for fidelity to a real donor flow.
    const phoneInput = root.locator('[data-testid="donor-phone"]');
    if (await phoneInput.isVisible().catch(() => false)) {
      await phoneInput.fill(DONOR.phone);
    }
    await root.locator('[data-testid="donor-next"]').click();

    // 3f. Payment — Card tab is the default. Wait for the Collect.js
    // iframes to render inside the [data-testid="card-mount"] container.
    const paymentPanelCard = root.locator('[data-testid="payment-panel-card"]');
    await expect(paymentPanelCard).toBeVisible({ timeout: 15_000 });

    const cardMount = root.locator('[data-testid="card-mount"]');
    await expect(cardMount).toBeVisible({ timeout: 15_000 });

    // Collect.js renders three iframes inside the mount. The exact number
    // can vary by Collect.js version — we wait for at least 3.
    await page.waitForFunction(
      () => {
        const root = document.querySelector("flock-donate");
        if (!root || !root.shadowRoot) return false;
        const iframes = root.shadowRoot.querySelectorAll(
          '[data-testid="card-mount"] iframe',
        );
        return iframes.length >= 3;
      },
      { timeout: 30_000 },
    );

    // Drive the Collect.js iframes. Playwright's frameLocator pierces
    // shadow DOM via the right CSS path.
    // Inside each iframe, the focused input has the same id as the field
    // (#ccnumber, #ccexp, #cvv) per Collect.js's documented inline mode.
    const numberFrame = root
      .locator('[data-testid="card-mount"] iframe')
      .first()
      .contentFrame();
    await numberFrame.locator("#ccnumber").fill(SANDBOX_CARD.number);

    const expFrame = root
      .locator('[data-testid="card-mount"] iframe')
      .nth(1)
      .contentFrame();
    await expFrame
      .locator("#ccexp")
      .fill(`${SANDBOX_CARD.expMonth}${SANDBOX_CARD.expYear}`);

    const cvvFrame = root
      .locator('[data-testid="card-mount"] iframe')
      .nth(2)
      .contentFrame();
    await cvvFrame.locator("#cvv").fill(SANDBOX_CARD.cvv);

    // Wait for the embed's "Card ready" status before clicking next.
    // The status div is rendered conditionally in payment-step's
    // _renderCardPanel only after Collect.js fires the paymentToken
    // callback. Per src/steps/payment-step.ts the text is
    // "Card ready (ending in XXXX)".
    const cardTokenStatus = root.locator(
      '[data-testid="card-token-status"]',
    );
    await expect(cardTokenStatus).toBeVisible({ timeout: 30_000 });
    await expect(cardTokenStatus).toContainText(/card ready/i, {
      timeout: 30_000,
    });

    await root.locator('[data-testid="payment-next"]').click();

    // 3g. Confirmation step.
    const submit = root.locator('[data-testid="confirmation-submit"]');
    await expect(submit).toBeVisible({ timeout: 10_000 });
    await submit.click();

    // 4. Success state.
    const successInline = root.locator('[data-testid="success-inline"]');
    await expect(successInline).toBeVisible({ timeout: 30_000 });

    const successAmount = root.locator('[data-testid="success-amount"]');
    await expect(successAmount).toContainText(`$${dollars}`);

    const confirmation = root.locator('[data-testid="success-confirmation"]');
    await expect(confirmation).toBeVisible();
    const confirmationText = await confirmation.innerText();
    expect(
      confirmationText.length,
      "confirmation text should be non-empty",
    ).toBeGreaterThan(0);

    // 5. Webhook delivery — poll the orchestrator's sink JSONL for a
    // donation.completed envelope. The delivery worker fires on a short
    // interval (<5s normally), but allow up to WEBHOOK_WAIT_SECONDS for
    // CI noise.
    console.log(
      `[smoke] waiting up to ${WEBHOOK_WAIT_SECONDS}s for ` +
        `donation.completed at ${sb.webhook_sink_path}`,
    );
    const env = await waitForEvent(
      sb.webhook_sink_path,
      "donation.completed",
      WEBHOOK_WAIT_SECONDS,
    );
    expect(env.signature, "webhook envelope has Flock-Signature header").toBeTruthy();
    expect(env.parsed["type"]).toBe("donation.completed");
    // The envelope body's data.object.donation_id should match the
    // confirmation_id from the success step (modulo prefix). We don't
    // assert exact equality because the embed shows a confirmation_id
    // distinct from the donation_id — they're related but not identical.
    expect(env.parsed["data"]).toBeTruthy();
  });
});
