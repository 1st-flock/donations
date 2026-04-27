// verify_webhook is a runnable example HTTP server that verifies
// inbound 1st Flock donations-embed webhooks and dispatches the typed
// payload by event type.
//
// Run:
//
//	export FLOCK_WEBHOOK_SECRET=whsec_…
//	go run ./examples/verify_webhook
//	# then POST a signed delivery to http://localhost:8080/webhook
//
// In production, the customer's webhook endpoint URL is configured in
// the 1st Flock account portal; the signing secret is shown once at
// endpoint creation and must be persisted server-side.
package main

import (
	"io"
	"log"
	"net/http"
	"os"

	donationsembed "gitlab.com/1st-flock/donations/go/donations-embed"
)

func main() {
	secret := []byte(os.Getenv("FLOCK_WEBHOOK_SECRET"))
	if len(secret) == 0 {
		log.Fatal("FLOCK_WEBHOOK_SECRET is required")
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/webhook", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		// IMPORTANT: pass the EXACT body bytes — re-marshaling JSON
		// would produce different bytes and drop the signature.
		body, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(w, "read body", http.StatusBadRequest)
			return
		}

		evt, err := donationsembed.VerifyWebhook(body, r.Header.Get("Flock-Signature"), secret)
		if err != nil {
			log.Printf("verify failed: %v", err)
			http.Error(w, "bad signature", http.StatusUnauthorized)
			return
		}

		switch evt.Type {
		case donationsembed.EventDonationCompleted:
			don, err := evt.DonationData()
			if err != nil {
				log.Printf("decode donation.completed: %v", err)
				http.Error(w, "bad payload", http.StatusBadRequest)
				return
			}
			log.Printf("donation completed: %s for %d cents", don.ConfirmationID, don.GrossAmountCents)

		case donationsembed.EventDonationRefunded:
			ref, err := evt.DonationRefundedData()
			if err != nil {
				log.Printf("decode donation.refunded: %v", err)
				http.Error(w, "bad payload", http.StatusBadRequest)
				return
			}
			log.Printf("donation refunded: %s, %d cents returned", ref.ConfirmationID, ref.RefundAmountCents)

		case donationsembed.EventRecurringActivated,
			donationsembed.EventRecurringPaymentSucceeded,
			donationsembed.EventRecurringPaymentFailed:
			rec, err := evt.RecurringData()
			if err != nil {
				log.Printf("decode recurring.*: %v", err)
				http.Error(w, "bad payload", http.StatusBadRequest)
				return
			}
			log.Printf("recurring %s: schedule %s status=%s", evt.Type, rec.ID, rec.Status)

		case donationsembed.EventRecurringCancelled:
			rec, err := evt.RecurringCancelledData()
			if err != nil {
				log.Printf("decode recurring.cancelled: %v", err)
				http.Error(w, "bad payload", http.StatusBadRequest)
				return
			}
			log.Printf("recurring cancelled: schedule %s", rec.RecurringID)

		case donationsembed.EventKeyFrozen:
			kd, err := evt.KeyData()
			if err != nil {
				log.Printf("decode key.frozen: %v", err)
				http.Error(w, "bad payload", http.StatusBadRequest)
				return
			}
			log.Printf("key frozen: pair %s reason=%s — rotate immediately", kd.KeyPairID, kd.Reason)

		default:
			log.Printf("ignoring unhandled event type %q", evt.Type)
		}

		w.WriteHeader(http.StatusNoContent)
	})

	addr := ":8080"
	log.Printf("listening on %s/webhook", addr)
	if err := http.ListenAndServe(addr, mux); err != nil {
		log.Fatal(err)
	}
}
