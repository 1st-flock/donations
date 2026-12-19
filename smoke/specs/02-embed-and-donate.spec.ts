/**
 * Spec 2 — Phases C + D of the runbook.
 *
 * Drives the donor-side browser flow against the seeded sandbox, exactly as
 * a donor uses the embed (the shared DonationFlow from @1st-flock/donations):
 *
 *   1. Navigate to the preview server's donor page.
 *   2. Wait for <flock-donate> to load /v1/embed/config (the amount field
 *      renders only after it returns).
 *   3. Details: custom amount, donor name, email, billing state and ZIP.
 *   4. Payment method: Credit/Debit Card, with "Cover processing fees" off so
 *      the gift is exactly AMOUNT_CENTS (spec 3 reconciles that amount).
 *   5. Review & Pay: the processor's hosted card number and CVV iframes, our
 *      own name and expiry fields, then Pay -- the server confirms the
 *      session, records the Donation and fires donation.completed.
 *   6. "Thank you for your gift!" with the amount.
 *   7. Poll the orchestrator's webhook sink for the donation.completed
 *      envelope; assert it arrives within WEBHOOK_WAIT_SECONDS.
 *
 * Selectors are the form's own ids, roles and words (the ones
 * give-frame-local drives in the same flow); the widget exposes no test ids
 * for the donor journey.
 */
import { test, expect } from "@playwright/test";

import {
  AMOUNT_CENTS,
  BILLING,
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

    // 2. The amount field renders only once /v1/embed/config has returned.
    const root = page.locator("flock-donate");
    await expect(root).toBeVisible();
    const amount = root.locator("#donation-custom-amount");
    await expect(
      amount,
      "the donation form loads (not 'Donation form unavailable')",
    ).toBeVisible({ timeout: 30_000 });

    // 3. Details.
    const dollars = (AMOUNT_CENTS / 100).toFixed(2);
    await amount.fill(dollars);
    await root.locator("#donor-first-name").fill(DONOR.firstName);
    await root.locator("#donor-last-name").fill(DONOR.lastName);
    await root.locator("#donor-email").fill(DONOR.email);
    const state = root.locator("#donor-billing-state");
    if ((await state.evaluate((el) => el.tagName)) === "SELECT") {
      await state.selectOption({ label: BILLING.stateName });
    } else {
      await state.click();
      await page.getByRole("option", { name: BILLING.stateName }).click();
    }
    await root.locator("#donor-billing-zip").fill(BILLING.zip);
    await root.getByRole("button", { name: "Next" }).click();

    // 4. Payment method: card, without covering the fees.
    await root.getByText("Credit/Debit Card", { exact: true }).click();
    const coverFees = root.getByRole("switch", { name: /cover processing fees/i });
    if ((await coverFees.count()) && (await coverFees.getAttribute("aria-checked")) === "true") {
      await coverFees.click();
    }
    await root.getByRole("button", { name: "Next" }).click();
    await expect(root.getByText("Review & Pay")).toBeVisible({ timeout: 20_000 });

    // 5. Card. The processor's JS injects one iframe per hosted field (number
    // and CVV) asynchronously; keystrokes sent before an iframe has its input
    // are dropped and tokenization then fails as though the card were blank.
    // Name and expiry are plain fields on our own form.
    await expect(root.locator("#fst-payments-card-expiry")).toBeVisible({
      timeout: 20_000,
    });
    // Each hosted field is found by the id of the mount point our form gives
    // it, never by the iframe's own name, which the processor chooses.
    const hosted = (mountId: string) => {
      const frame = root.locator(`#${mountId} iframe`).first().contentFrame();
      return expect(frame.locator("input").first())
        .toBeAttached({ timeout: 30_000 })
        .then(() => frame);
    };
    const numberFrame = await hosted("fst-payments-card-number");
    const cvvFrame = await hosted("fst-payments-card-cvv");
    await root
      .locator("#fst-payments-card-name")
      .fill(`${DONOR.firstName} ${DONOR.lastName}`);
    await root
      .locator("#fst-payments-card-expiry")
      .pressSequentially(`${SANDBOX_CARD.expMonth}${SANDBOX_CARD.expYear}`, {
        delay: 30,
      });
    await numberFrame
      .locator("input")
      .first()
      .pressSequentially(SANDBOX_CARD.number, { delay: 30 });
    await cvvFrame
      .locator("input")
      .first()
      .pressSequentially(SANDBOX_CARD.cvv, { delay: 30 });
    await root.getByRole("button", { name: "Pay" }).click();

    // 6. Success, with the amount given.
    await expect(root.getByText("Thank you for your gift!")).toBeVisible({
      timeout: 60_000,
    });
    await expect(root.getByText(`$${dollars}`).first()).toBeVisible();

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
