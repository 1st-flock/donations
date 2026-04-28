// Package donationsembed is the official Go SDK for the 1st Flock
// Donations Embed API.
//
// The SDK is server-side only. It authenticates with a secret key
// (sk_live_… or sk_test_…) and exposes typed methods for every endpoint
// in the Customer SDK cohort, plus a constant-time webhook signature
// verifier.
//
// # Quick start
//
//	c, err := donationsembed.New("sk_test_…")
//	if err != nil {
//	    log.Fatal(err)
//	}
//
//	page, err := c.ListDonations(ctx, &donationsembed.ListDonationsParams{Limit: 50})
//	if err != nil {
//	    log.Fatal(err)
//	}
//	for _, d := range page.Donations {
//	    fmt.Println(d.ConfirmationID, d.GrossAmountCents)
//	}
//
// # Webhook verification
//
//	evt, err := donationsembed.VerifyWebhook(body, r.Header.Get("Flock-Signature"), secret)
//	if err != nil {
//	    http.Error(w, "bad signature", http.StatusUnauthorized)
//	    return
//	}
//	switch evt.Type {
//	case donationsembed.EventDonationCompleted:
//	    don, _ := evt.DonationData()
//	    // …
//	}
//
// All amounts are integer cents. Timestamps in API responses are RFC 3339
// strings; timestamps inside webhook envelopes are integer Unix epoch
// seconds.
//
// # Environment detection
//
// The constructor parses the secret-key prefix and exposes the
// resolved environment via (*Client).Environment(): "live" for
// sk_live_… keys and "test" for sk_test_… keys. The same API host
// (api.1stflock.com) is used in both environments — the platform
// routes between production and sandbox processors based on the
// supplied secret key.
//
// # Thread safety
//
// A *Client is safe for concurrent use by multiple goroutines once
// constructed. Per-call options (idempotency keys, custom headers) are
// passed positionally to each method and never mutate Client state.
package donationsembed

// Version is the SDK release tag emitted in the User-Agent header.
const Version = "1.0.0"
