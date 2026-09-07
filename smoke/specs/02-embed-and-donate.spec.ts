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
 *      hosted card-field mount.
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

// The donor flow includes card tokenization (network to the processor's JS
// host), one /v1/embed/sessions/:id/confirm call (network to the
// orchestrator and the processor), and the webhook delivery polling.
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

    // 3f. Payment — Card tab is the default. The processor's JS mounts one
    // iframe per hosted field into the ids the shared payments library
    // registers (PAYMENT_MOUNT_IDS in libraries/node/payments).
    //
    // TWO iframes, not three: only the number and the CVV are hosted. Expiry
    // is a plain field on our own form, passed to tokenize() as a value --
    // the previous processor iframed it as a third field, which is why this
    // spec used to wait for three and type into a #ccexp that no longer
    // exists.
    const paymentPanelCard = root.locator('[data-testid="payment-panel-card"]');
    await expect(paymentPanelCard).toBeVisible({ timeout: 15_000 });

    const numberMount = root.locator("#fst-payments-card-number");
    await expect(numberMount).toBeVisible({ timeout: 15_000 });

    // The constructor registers the mount points; the iframes are injected
    // asynchronously by showCardForm(). Wait for both before typing --
    // keystrokes sent before the iframe exists are silently dropped and
    // tokenization then fails as though the card were blank.
    await page.waitForFunction(
      () => {
        const host = document.querySelector("flock-donate");
        const scope = host?.shadowRoot ?? document;
        return (
          !!scope.querySelector("#fst-payments-card-number iframe") &&
          !!scope.querySelector("#fst-payments-card-cvv iframe")
        );
      },
      { timeout: 30_000 },
    );

    const numberFrame = root
      .locator("#fst-payments-card-number iframe")
      .first()
      .contentFrame();
    await numberFrame.locator("input").first().fill(SANDBOX_CARD.number);

    const cvvFrame = root
      .locator("#fst-payments-card-cvv iframe")
      .first()
      .contentFrame();
    await cvvFrame.locator("input").first().fill(SANDBOX_CARD.cvv);

    // Expiry is ours, not the processor's — a normal input in our form.
    const expiryField = root.locator('[data-testid="card-expiry"]');
    if (await expiryField.count()) {
      await expiryField.fill(
        `${SANDBOX_CARD.expMonth}/${SANDBOX_CARD.expYear}`,
      );
    }

    // Wait for the embed's "Card ready" status before clicking next. The
    // status is rendered only once tokenization has returned a token, so it
    // is the signal that the hosted fields were actually accepted rather
    // than merely present.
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
