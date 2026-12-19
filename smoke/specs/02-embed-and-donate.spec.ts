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
 *   7. The webhook: main-api wrote a donation.completed delivery record for
 *      this donation, and its outbound guard refused the orchestrator's local
 *      http://127.0.0.1 receiver with the reason the church is shown (see
 *      _lib/delivery-record.ts for why the smoke stops at the record).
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
import { waitForDeliveryRecord } from "./_lib/delivery-record";

// The donor flow includes card tokenization (network to the processor's JS
// host), one /v1/embed/sessions/:id/confirm call (network to the
// orchestrator and the processor), and polling for the delivery record.
test.setTimeout(180_000);

test.describe("Phase C + D — donor walks the embed and gives $5", () => {
  test("end-to-end card donation lands and its webhook delivery is recorded", async ({ page }) => {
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
    const confirmed = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        /\/v1\/embed\/sessions\/[^/]+\/confirm$/.test(new URL(r.url()).pathname),
      { timeout: 90_000 },
    );
    await root.getByRole("button", { name: "Pay" }).click();
    const confirmRes = await confirmed;
    expect(confirmRes.status(), "confirm succeeds").toBe(200);
    const donationId = ((await confirmRes.json()) as { donation_id?: string })
      .donation_id;
    expect(donationId, "confirm returns the donation id").toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    // 6. Success, with the amount given.
    await expect(root.getByText("Thank you for your gift!")).toBeVisible({
      timeout: 60_000,
    });
    await expect(root.getByText(`$${dollars}`).first()).toBeVisible();

    // 7. The webhook delivery record. main-api queued donation.completed for
    // this donation and its sender refused the local http receiver, without
    // retrying, giving the church the reason. (Delivery to a public HTTPS
    // address and save-time refusal are main-api's own tests.)
    console.log(
      `[smoke] waiting up to ${WEBHOOK_WAIT_SECONDS}s for the ` +
        `donation.completed delivery record of ${donationId}`,
    );
    const delivery = await waitForDeliveryRecord(
      sb.organization_id,
      donationId as string,
      WEBHOOK_WAIT_SECONDS,
    );
    expect(delivery.event_type).toBe("donation.completed");
    expect(
      delivery.failure_reason,
      "the guard refused the http receiver, with the church's reason",
    ).toBe(
      "Not sent: The address must start with https://. Update the webhook address in your giving settings.",
    );
    expect(delivery.next_retry_at, "a refused address is not retried").toBeNull();
  });
});
