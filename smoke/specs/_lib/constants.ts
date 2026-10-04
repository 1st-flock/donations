/**
 * Hard limits + canonical values for the donations-embed smoke suite.
 *
 * These are NOT operator-tunable beyond what's documented; the values are
 * pinned here so that "the spec under-charged the church's processor sandbox by
 * accident" is impossible.
 */

/** Bounded amount the smoke ever attempts to charge. ($5.00) */
export const AMOUNT_CENTS = Number.parseInt(
  process.env["SMOKE_AMOUNT_CENTS"] ?? "500",
  10,
);

/** Hard upper bound. The harness aborts if AMOUNT_CENTS exceeds this. */
export const MAX_ALLOWED_AMOUNT_CENTS = 1000;

/** processor canonical sandbox card. */
export const SANDBOX_CARD = {
  number: "4111111111111111",
  expMonth: "10",
  expYear: "29",
  cvv: "123",
} as const;

/** Donor identity used by every spec; deterministic so reconcile assertions
 *  can match by email. */
export const DONOR = {
  firstName: "Smoke",
  lastName: "Donor",
  email: "smoke+donor@1stflock.example",
  phone: "+15555550100",
} as const;

/** The donor's billing address as the form asks for it (state and ZIP). */
export const BILLING = {
  stateName: "New York",
  zip: "10001",
} as const;

/** Webhook events the smoke configures + asserts against. Mirrors the
 *  orchestrator default in main-api/tests/integration/sandbox/_orchestrator.py. */
export const WEBHOOK_EVENTS: ReadonlyArray<string> = [
  "donation.created",
  "donation.completed",
  "donation.failed",
  "donation.refunded",
  "recurring.activated",
  "recurring.cancelled",
  "recurring.payment_succeeded",
  "recurring.payment_failed",
  "key.frozen",
];

/** Webhook wait window — how long the spec polls for donation.completed. */
export const WEBHOOK_WAIT_SECONDS = Number.parseInt(
  process.env["WEBHOOK_WAIT_SECONDS"] ?? "60",
  10,
);

/** Validate constants on module load. Throwing here prevents any spec
 *  from even starting if the limits are wrong. */
if (AMOUNT_CENTS > MAX_ALLOWED_AMOUNT_CENTS) {
  throw new Error(
    `[smoke] SMOKE_AMOUNT_CENTS=${AMOUNT_CENTS} exceeds the hard ` +
      `MAX_ALLOWED_AMOUNT_CENTS=${MAX_ALLOWED_AMOUNT_CENTS}. The smoke is ` +
      `ONLY for sandbox $5 charges; refusing to run.`,
  );
}
