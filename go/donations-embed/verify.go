package donationsembed

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// WebhookTolerance is the maximum allowed clock skew between the t=… in
// a Flock-Signature header and the verifying host's wall-clock. Per spec
// §6.7. Mirrored across the Node, Python, and Go SDKs.
const WebhookTolerance = 5 * time.Minute

// Event is the verified, parsed envelope emitted by VerifyWebhook.
//
// Data is the raw JSON of the envelope's data field. Use the typed
// helpers (DonationData, DonationCreatedData, DonationRefundedData,
// RecurringData, RecurringCancelledData, KeyData) to decode it into the
// payload struct that matches Type.
type Event struct {
	ID       string          `json:"id"`
	Type     EventType       `json:"type"`
	Created  int64           `json:"created"`
	LiveMode bool            `json:"live_mode"`
	Data     json.RawMessage `json:"data"`
}

// VerifyWebhook verifies the body against the Flock-Signature header
// using the provided shared secret, parses the envelope, and returns it.
//
// On success the signature was valid AND the timestamp is within
// WebhookTolerance of the current wall-clock. On failure the returned
// error is one of the sentinel webhook errors (ErrSignatureMismatch,
// ErrTimestampOutOfRange, ErrSignatureMalformed) or a wrapped JSON
// parse error if the body is not a valid envelope after the signature
// check passes.
//
// IMPORTANT: pass the EXACT body bytes you received over the wire — the
// signature is computed over <ts>.<body> as raw bytes, so re-marshaling
// the JSON before verification will drop the signature on the floor.
//
// Use VerifyWebhookAt for unit tests or any flow that needs a controlled
// clock. The default entry point reads time.Now internally.
func VerifyWebhook(body []byte, header string, secret []byte) (*Event, error) {
	return VerifyWebhookAt(body, header, secret, time.Now())
}

// VerifyWebhookAt is the testable variant of VerifyWebhook with an
// explicit "now" anchor. Production callers should use VerifyWebhook.
func VerifyWebhookAt(body []byte, header string, secret []byte, now time.Time) (*Event, error) {
	ts, digests, err := parseFlockSignature(header)
	if err != nil {
		return nil, err
	}

	// Replay-prevention: timestamps outside the tolerance are rejected
	// even when the digest is valid, because a captured-and-replayed
	// delivery would still carry a valid signature against an old t=.
	skew := now.Unix() - ts
	if skew < 0 {
		skew = -skew
	}
	if skew > int64(WebhookTolerance.Seconds()) {
		return nil, ErrTimestampOutOfRange
	}

	expected := computeWebhookDigest(secret, ts, body)
	expectedBytes := []byte(expected)
	matched := false
	for _, d := range digests {
		// hmac.Equal is constant-time only when both inputs are the
		// same length — our digests are always 64-char hex, but a
		// forged header could supply something shorter. Length-mismatch
		// is fine to short-circuit (and Equal will return false anyway).
		if hmac.Equal(expectedBytes, []byte(d)) {
			matched = true
			break
		}
	}
	if !matched {
		return nil, ErrSignatureMismatch
	}

	var evt Event
	if err := json.Unmarshal(body, &evt); err != nil {
		return nil, fmt.Errorf("donationsembed: webhook envelope parse failed: %w", err)
	}
	return &evt, nil
}

// parseFlockSignature returns the timestamp + every v1=… digest carried
// in the header. Unknown scheme prefixes (v0=, v2=, …) are silently
// dropped to leave room for forward-compatible rollouts.
func parseFlockSignature(header string) (int64, []string, error) {
	if strings.TrimSpace(header) == "" {
		return 0, nil, ErrSignatureMalformed
	}
	var ts int64
	tsSeen := false
	digests := make([]string, 0, 2)
	for _, raw := range strings.Split(header, ",") {
		part := strings.TrimSpace(raw)
		switch {
		case strings.HasPrefix(part, "t="):
			n, err := strconv.ParseInt(strings.TrimPrefix(part, "t="), 10, 64)
			if err != nil {
				return 0, nil, ErrSignatureMalformed
			}
			ts = n
			tsSeen = true
		case strings.HasPrefix(part, "v1="):
			d := strings.TrimPrefix(part, "v1=")
			if d != "" {
				digests = append(digests, d)
			}
		default:
			// Unknown scheme prefix — silently ignored.
		}
	}
	if !tsSeen {
		return 0, nil, ErrSignatureMalformed
	}
	if len(digests) == 0 {
		return 0, nil, ErrSignatureMalformed
	}
	return ts, digests, nil
}

// computeWebhookDigest returns the lowercase hex-encoded HMAC-SHA256 of
// "<ts>." || body using secret as the key. The dot is a literal ASCII
// byte; we use bytes-concat (not f-string) so a binary body is never
// passed through a UTF-8 decode pass.
func computeWebhookDigest(secret []byte, ts int64, body []byte) string {
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte(strconv.FormatInt(ts, 10)))
	mac.Write([]byte{'.'})
	mac.Write(body)
	return hex.EncodeToString(mac.Sum(nil))
}

// --- Typed payload helpers --------------------------------------------------

// DonationData unmarshals the envelope into a *DonationEventObject for
// donation.completed and donation.failed events. Returns an error for
// any other event type.
func (e *Event) DonationData() (*DonationEventObject, error) {
	if e.Type != EventDonationCompleted && e.Type != EventDonationFailed {
		return nil, fmt.Errorf("donationsembed: DonationData() called on %q event", e.Type)
	}
	var wrap struct {
		Object DonationEventObject `json:"object"`
	}
	if err := json.Unmarshal(e.Data, &wrap); err != nil {
		return nil, fmt.Errorf("donationsembed: DonationData unmarshal: %w", err)
	}
	return &wrap.Object, nil
}

// DonationCreatedData unmarshals the envelope into a
// *DonationCreatedEventObject. Errors for any non-donation.created event.
func (e *Event) DonationCreatedData() (*DonationCreatedEventObject, error) {
	if e.Type != EventDonationCreated {
		return nil, fmt.Errorf("donationsembed: DonationCreatedData() called on %q event", e.Type)
	}
	var wrap struct {
		Object DonationCreatedEventObject `json:"object"`
	}
	if err := json.Unmarshal(e.Data, &wrap); err != nil {
		return nil, fmt.Errorf("donationsembed: DonationCreatedData unmarshal: %w", err)
	}
	return &wrap.Object, nil
}

// DonationRefundedData unmarshals the envelope into a
// *DonationRefundedEventObject. Errors for any non-donation.refunded event.
func (e *Event) DonationRefundedData() (*DonationRefundedEventObject, error) {
	if e.Type != EventDonationRefunded {
		return nil, fmt.Errorf("donationsembed: DonationRefundedData() called on %q event", e.Type)
	}
	var wrap struct {
		Object DonationRefundedEventObject `json:"object"`
	}
	if err := json.Unmarshal(e.Data, &wrap); err != nil {
		return nil, fmt.Errorf("donationsembed: DonationRefundedData unmarshal: %w", err)
	}
	return &wrap.Object, nil
}

// RecurringData unmarshals the envelope into a *RecurringEventObject for
// recurring.activated, recurring.payment_succeeded, and
// recurring.payment_failed. Errors for any other event type.
func (e *Event) RecurringData() (*RecurringEventObject, error) {
	switch e.Type {
	case EventRecurringActivated, EventRecurringPaymentSucceeded, EventRecurringPaymentFailed:
		// ok
	default:
		return nil, fmt.Errorf("donationsembed: RecurringData() called on %q event", e.Type)
	}
	var wrap struct {
		Object RecurringEventObject `json:"object"`
	}
	if err := json.Unmarshal(e.Data, &wrap); err != nil {
		return nil, fmt.Errorf("donationsembed: RecurringData unmarshal: %w", err)
	}
	return &wrap.Object, nil
}

// RecurringCancelledData unmarshals the envelope into a
// *RecurringCancelledEventObject. Errors for any non-recurring.cancelled event.
func (e *Event) RecurringCancelledData() (*RecurringCancelledEventObject, error) {
	if e.Type != EventRecurringCancelled {
		return nil, fmt.Errorf("donationsembed: RecurringCancelledData() called on %q event", e.Type)
	}
	var wrap struct {
		Object RecurringCancelledEventObject `json:"object"`
	}
	if err := json.Unmarshal(e.Data, &wrap); err != nil {
		return nil, fmt.Errorf("donationsembed: RecurringCancelledData unmarshal: %w", err)
	}
	return &wrap.Object, nil
}

// KeyData unmarshals the envelope into a *KeyFrozenData. Errors for any
// non-key.frozen event.
func (e *Event) KeyData() (*KeyFrozenData, error) {
	if e.Type != EventKeyFrozen {
		return nil, fmt.Errorf("donationsembed: KeyData() called on %q event", e.Type)
	}
	var wrap struct {
		Object KeyFrozenData `json:"object"`
	}
	if err := json.Unmarshal(e.Data, &wrap); err != nil {
		return nil, fmt.Errorf("donationsembed: KeyData unmarshal: %w", err)
	}
	return &wrap.Object, nil
}
