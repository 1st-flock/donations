// refund_donation issues a partial or full refund against a donation.
//
// Run:
//
//	export FLOCK_API_KEY=sk_test_…
//	# full refund:
//	go run ./examples/refund_donation -donation 8a1b9c4d-1234-4321-9abc-def012345678
//	# partial refund:
//	go run ./examples/refund_donation -donation 8a1b9c4d-… -amount 1000 -reason "donor adjustment"
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"os"
	"time"

	donationsembed "gitlab.com/1st-flock/donations/go/donations-embed"
)

func main() {
	var (
		donationID = flag.String("donation", "", "donation ID to refund (UUID)")
		amount     = flag.Int64("amount", 0, "partial refund amount in cents (0 = full refund)")
		reason     = flag.String("reason", "", "optional human-readable refund reason")
	)
	flag.Parse()
	if *donationID == "" {
		fmt.Fprintln(os.Stderr, "donation flag is required")
		os.Exit(2)
	}

	apiKey := os.Getenv("FLOCK_API_KEY")
	if apiKey == "" {
		log.Fatal("FLOCK_API_KEY is required")
	}

	c, err := donationsembed.New(apiKey)
	if err != nil {
		log.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	params := &donationsembed.RefundParams{}
	if *amount > 0 {
		params.AmountCents = amount
	}
	if *reason != "" {
		params.Reason = reason
	}

	// Generate a use-case-prefixed idempotency key so a CLI re-run after
	// a network blip dedupes against the original side effect.
	idem := donationsembed.IdempotencyKey("refund")

	resp, err := c.RefundDonation(ctx, *donationID, params, donationsembed.WithIdempotencyKey(idem))
	if err != nil {
		var ve *donationsembed.ValidationError
		var nf *donationsembed.NotFoundError
		var bg *donationsembed.BadGatewayError
		switch {
		case errors.As(err, &ve):
			log.Fatalf("invalid request: %v (details=%v)", ve, ve.Details)
		case errors.As(err, &nf):
			log.Fatalf("donation not found: %v", nf)
		case errors.As(err, &bg):
			log.Fatalf("upstream gateway error — safe to retry the same idempotency key (%s): %v", idem, bg)
		default:
			log.Fatalf("refund failed: %v", err)
		}
	}

	fmt.Printf("refunded %d cents from donation %s (refund_id=%s, refunded_at=%s)\n",
		resp.RefundAmountCents, resp.DonationID, resp.ProcessorRefundID, resp.RefundedAt)
}
