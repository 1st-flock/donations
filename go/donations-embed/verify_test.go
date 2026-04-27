package donationsembed

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"gitlab.com/1st-flock/donations/go/donations-embed/internal/testfixtures"
)

// signTestHeader builds a Flock-Signature header bytewise matching the
// backend signer (<ts>.<body> raw bytes, HMAC-SHA256 hex).
func signTestHeader(t *testing.T, secret []byte, ts int64, body []byte) string {
	t.Helper()
	mac := hmac.New(sha256.New, secret)
	payload := append([]byte(fmt.Sprintf("%d.", ts)), body...)
	mac.Write(payload)
	return fmt.Sprintf("t=%d,v1=%s", ts, hex.EncodeToString(mac.Sum(nil)))
}

func TestVerifyWebhook_GoldenPath(t *testing.T) {
	t.Parallel()
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	body := []byte(`{"id":"evt_1","type":"donation.completed","created":1717881425,"live_mode":true,"data":{"object":{"id":"don_1"}}}`)
	now := time.Now().Unix()
	header := signTestHeader(t, secret, now, body)

	evt, err := VerifyWebhookAt(body, header, secret, time.Unix(now, 0))
	if err != nil {
		t.Fatalf("verify: %v", err)
	}
	if evt.Type != EventDonationCompleted {
		t.Fatalf("type: got %q want %q", evt.Type, EventDonationCompleted)
	}
	if evt.ID != "evt_1" {
		t.Fatalf("id: got %q", evt.ID)
	}
	if evt.LiveMode != true {
		t.Fatalf("live_mode: got %v", evt.LiveMode)
	}
	if evt.Created != 1717881425 {
		t.Fatalf("created: got %d", evt.Created)
	}
}

func TestVerifyWebhook_WrongSecret_ReturnsMismatch(t *testing.T) {
	t.Parallel()
	body := []byte(`{"id":"evt_1","type":"donation.completed","created":1,"live_mode":false,"data":{}}`)
	now := time.Now().Unix()
	header := signTestHeader(t, []byte("real_secret_xxxxxxxxxxxxxxxxxxxxx"), now, body)

	_, err := VerifyWebhookAt(body, header, []byte("wrong_secret_xxxxxxxxxxxxxxxxxxx"), time.Unix(now, 0))
	if !errors.Is(err, ErrSignatureMismatch) {
		t.Fatalf("expected ErrSignatureMismatch, got %v", err)
	}
}

func TestVerifyWebhook_TamperedBody_ReturnsMismatch(t *testing.T) {
	t.Parallel()
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	body := []byte(`{"id":"evt_1","type":"donation.completed","created":1,"live_mode":true,"data":{}}`)
	now := time.Now().Unix()
	header := signTestHeader(t, secret, now, body)
	tampered := []byte(`{"id":"evt_1","type":"donation.completed","created":1,"live_mode":false,"data":{}}`)

	_, err := VerifyWebhookAt(tampered, header, secret, time.Unix(now, 0))
	if !errors.Is(err, ErrSignatureMismatch) {
		t.Fatalf("expected ErrSignatureMismatch, got %v", err)
	}
}

func TestVerifyWebhook_TimestampInPast_BeyondTolerance(t *testing.T) {
	t.Parallel()
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	body := []byte(`{"id":"evt_1","type":"donation.completed","created":1,"live_mode":true,"data":{}}`)
	signedAt := time.Now().Add(-10 * time.Minute).Unix()
	header := signTestHeader(t, secret, signedAt, body)

	_, err := VerifyWebhookAt(body, header, secret, time.Now())
	if !errors.Is(err, ErrTimestampOutOfRange) {
		t.Fatalf("expected ErrTimestampOutOfRange, got %v", err)
	}
}

func TestVerifyWebhook_TimestampInFuture_BeyondTolerance(t *testing.T) {
	t.Parallel()
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	body := []byte(`{"id":"evt_1","type":"donation.completed","created":1,"live_mode":true,"data":{}}`)
	signedAt := time.Now().Add(10 * time.Minute).Unix()
	header := signTestHeader(t, secret, signedAt, body)

	_, err := VerifyWebhookAt(body, header, secret, time.Now())
	if !errors.Is(err, ErrTimestampOutOfRange) {
		t.Fatalf("expected ErrTimestampOutOfRange, got %v", err)
	}
}

func TestVerifyWebhook_TimestampAtToleranceBoundary_Accepted(t *testing.T) {
	t.Parallel()
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	body := []byte(`{"id":"evt_1","type":"donation.completed","created":1,"live_mode":true,"data":{}}`)
	now := time.Now()
	signedAt := now.Add(-WebhookTolerance + time.Second).Unix() // 1s inside the window
	header := signTestHeader(t, secret, signedAt, body)

	if _, err := VerifyWebhookAt(body, header, secret, now); err != nil {
		t.Fatalf("expected acceptance at boundary, got %v", err)
	}
}

func TestVerifyWebhook_MalformedHeader_NoTimestamp(t *testing.T) {
	t.Parallel()
	_, err := VerifyWebhookAt([]byte(`{}`), "v1=deadbeef", []byte("secret"), time.Now())
	if !errors.Is(err, ErrSignatureMalformed) {
		t.Fatalf("expected ErrSignatureMalformed, got %v", err)
	}
}

func TestVerifyWebhook_MalformedHeader_NoSignature(t *testing.T) {
	t.Parallel()
	_, err := VerifyWebhookAt([]byte(`{}`), "t=1717881425", []byte("secret"), time.Now())
	if !errors.Is(err, ErrSignatureMalformed) {
		t.Fatalf("expected ErrSignatureMalformed, got %v", err)
	}
}

func TestVerifyWebhook_MalformedHeader_NonIntegerTimestamp(t *testing.T) {
	t.Parallel()
	_, err := VerifyWebhookAt([]byte(`{}`), "t=notanumber,v1=deadbeef", []byte("secret"), time.Now())
	if !errors.Is(err, ErrSignatureMalformed) {
		t.Fatalf("expected ErrSignatureMalformed, got %v", err)
	}
}

func TestVerifyWebhook_MalformedHeader_Empty(t *testing.T) {
	t.Parallel()
	_, err := VerifyWebhookAt([]byte(`{}`), "", []byte("secret"), time.Now())
	if !errors.Is(err, ErrSignatureMalformed) {
		t.Fatalf("expected ErrSignatureMalformed for empty header, got %v", err)
	}
}

func TestVerifyWebhook_MalformedBody_RejectedAfterSigCheck(t *testing.T) {
	t.Parallel()
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	// Body is signed correctly but is not valid JSON, so the envelope
	// parse fails AFTER the HMAC check passes. We expect a non-sentinel
	// error to bubble up; the important property is the signature was
	// validated first.
	body := []byte(`{not json`)
	now := time.Now().Unix()
	header := signTestHeader(t, secret, now, body)

	_, err := VerifyWebhookAt(body, header, secret, time.Unix(now, 0))
	if err == nil {
		t.Fatalf("expected error for malformed body")
	}
	if errors.Is(err, ErrSignatureMismatch) || errors.Is(err, ErrTimestampOutOfRange) || errors.Is(err, ErrSignatureMalformed) {
		t.Fatalf("malformed-body error must be distinct from sentinel verification errors, got %v", err)
	}
}

func TestVerifyWebhook_MultipleV1Entries_AnyMatchAccepted(t *testing.T) {
	t.Parallel()
	// Backend rotates secrets and emits two v1=… entries. The verifier
	// should accept the delivery if EITHER matches the configured secret.
	current := []byte("whsec_current_xxxxxxxxxxxxxxxxxxx")
	previous := []byte("whsec_previous_xxxxxxxxxxxxxxxxxx")
	body := []byte(`{"id":"evt_1","type":"donation.completed","created":1,"live_mode":true,"data":{}}`)
	now := time.Now().Unix()

	macCur := hmac.New(sha256.New, current)
	macCur.Write(append([]byte(fmt.Sprintf("%d.", now)), body...))
	digCur := hex.EncodeToString(macCur.Sum(nil))

	macPrev := hmac.New(sha256.New, previous)
	macPrev.Write(append([]byte(fmt.Sprintf("%d.", now)), body...))
	digPrev := hex.EncodeToString(macPrev.Sum(nil))

	header := fmt.Sprintf("t=%d,v1=%s,v1=%s", now, digCur, digPrev)

	// Verify against the current secret (matches first entry).
	if _, err := VerifyWebhookAt(body, header, current, time.Unix(now, 0)); err != nil {
		t.Fatalf("current secret should match: %v", err)
	}
	// Verify against the previous secret (matches second entry).
	if _, err := VerifyWebhookAt(body, header, previous, time.Unix(now, 0)); err != nil {
		t.Fatalf("previous secret should match: %v", err)
	}
}

func TestVerifyWebhook_UnknownSchemeIgnored(t *testing.T) {
	t.Parallel()
	// A v0= prefix or other unknown schemes must be silently ignored to
	// allow forward-compatible rollouts.
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	body := []byte(`{"id":"evt_1","type":"donation.completed","created":1,"live_mode":true,"data":{}}`)
	now := time.Now().Unix()
	mac := hmac.New(sha256.New, secret)
	mac.Write(append([]byte(fmt.Sprintf("%d.", now)), body...))
	dig := hex.EncodeToString(mac.Sum(nil))
	header := fmt.Sprintf("t=%d,v0=ignored,v1=%s,v2=alsoignored", now, dig)

	if _, err := VerifyWebhookAt(body, header, secret, time.Unix(now, 0)); err != nil {
		t.Fatalf("verify: %v", err)
	}
}

func TestVerifyWebhook_HeaderWhitespaceTolerant(t *testing.T) {
	t.Parallel()
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	body := []byte(`{"id":"evt_1","type":"donation.completed","created":1,"live_mode":true,"data":{}}`)
	now := time.Now().Unix()
	mac := hmac.New(sha256.New, secret)
	mac.Write(append([]byte(fmt.Sprintf("%d.", now)), body...))
	dig := hex.EncodeToString(mac.Sum(nil))
	header := fmt.Sprintf("  t=%d ,  v1=%s  ", now, dig)

	if _, err := VerifyWebhookAt(body, header, secret, time.Unix(now, 0)); err != nil {
		t.Fatalf("whitespace-padded header should parse: %v", err)
	}
}

func TestEvent_DonationData_RoundTrip(t *testing.T) {
	t.Parallel()
	envelope := struct {
		ID       string `json:"id"`
		Type     string `json:"type"`
		Created  int64  `json:"created"`
		LiveMode bool   `json:"live_mode"`
		Data     struct {
			Object DonationEventObject `json:"object"`
		} `json:"data"`
	}{
		ID: "evt_1", Type: "donation.completed", Created: 1, LiveMode: true,
	}
	envelope.Data.Object = DonationEventObject{
		ID:               "8a1b9c4d-1234-4321-9abc-def012345678",
		ConfirmationID:   "don_8a1b9c4d",
		Donor:            EventDonor{Name: "Sam", Email: "sam@example.com"},
		GrossAmountCents: 5175,
		FeeAmountCents:   175,
		NetAmountCents:   5000,
		PaymentMethod:    PaymentMethod{Type: PaymentMethodCard, Last4: "4242"},
		Status:           DonationStatusCompleted,
	}
	body, _ := json.Marshal(envelope)
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	now := time.Now().Unix()
	header := signTestHeader(t, secret, now, body)

	evt, err := VerifyWebhookAt(body, header, secret, time.Unix(now, 0))
	if err != nil {
		t.Fatalf("verify: %v", err)
	}
	don, err := evt.DonationData()
	if err != nil {
		t.Fatalf("DonationData: %v", err)
	}
	if don.ID != "8a1b9c4d-1234-4321-9abc-def012345678" || don.Status != DonationStatusCompleted {
		t.Fatalf("donation data: %+v", don)
	}
}

func TestEvent_DonationData_RejectsWrongType(t *testing.T) {
	t.Parallel()
	body := []byte(`{"id":"evt_1","type":"recurring.activated","created":1,"live_mode":true,"data":{"object":{}}}`)
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	now := time.Now().Unix()
	header := signTestHeader(t, secret, now, body)

	evt, err := VerifyWebhookAt(body, header, secret, time.Unix(now, 0))
	if err != nil {
		t.Fatalf("verify: %v", err)
	}
	if _, err := evt.DonationData(); err == nil {
		t.Fatalf("expected type-mismatch error from DonationData on recurring.* event")
	}
}

func TestEvent_RecurringData_RoundTrip(t *testing.T) {
	t.Parallel()
	envelope := struct {
		ID       string `json:"id"`
		Type     string `json:"type"`
		Created  int64  `json:"created"`
		LiveMode bool   `json:"live_mode"`
		Data     struct {
			Object RecurringEventObject `json:"object"`
		} `json:"data"`
	}{
		ID: "evt_2", Type: "recurring.activated", Created: 1, LiveMode: true,
	}
	envelope.Data.Object = RecurringEventObject{
		ID:            "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab",
		Donor:         EventDonor{Name: "Sam", Email: "sam@example.com"},
		AmountCents:   5000,
		Interval:      RecurringIntervalMonthly,
		IntervalCount: 1,
		Status:        RecurringStatusActive,
	}
	body, _ := json.Marshal(envelope)
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	now := time.Now().Unix()
	header := signTestHeader(t, secret, now, body)

	evt, _ := VerifyWebhookAt(body, header, secret, time.Unix(now, 0))
	rec, err := evt.RecurringData()
	if err != nil {
		t.Fatalf("RecurringData: %v", err)
	}
	if rec.Status != RecurringStatusActive || rec.Interval != RecurringIntervalMonthly {
		t.Fatalf("recurring data: %+v", rec)
	}
}

func TestEvent_KeyData_RoundTrip(t *testing.T) {
	t.Parallel()
	envelope := struct {
		ID       string `json:"id"`
		Type     string `json:"type"`
		Created  int64  `json:"created"`
		LiveMode bool   `json:"live_mode"`
		Data     struct {
			Object KeyFrozenData `json:"object"`
		} `json:"data"`
	}{
		ID: "evt_3", Type: "key.frozen", Created: 1, LiveMode: true,
	}
	envelope.Data.Object = KeyFrozenData{
		KeyPairID: "7c8d9e10-1234-4321-9abc-def012345678",
		PKPrefix:  "pk_live_a1b2c3d4",
		Reason:    KeyFrozenReasonCardTesting,
		FrozenAt:  "2026-04-25T18:35:00Z",
	}
	body, _ := json.Marshal(envelope)
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	now := time.Now().Unix()
	header := signTestHeader(t, secret, now, body)

	evt, _ := VerifyWebhookAt(body, header, secret, time.Unix(now, 0))
	kd, err := evt.KeyData()
	if err != nil {
		t.Fatalf("KeyData: %v", err)
	}
	if kd.Reason != KeyFrozenReasonCardTesting {
		t.Fatalf("reason: %q", kd.Reason)
	}
}

func TestVerifyWebhook_DefaultClock_ProductionEntryPoint(t *testing.T) {
	t.Parallel()
	// VerifyWebhook (no At suffix) uses time.Now internally; sign for
	// time.Now().Unix() and verify it goes through.
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	body := []byte(`{"id":"evt_1","type":"donation.completed","created":1,"live_mode":true,"data":{}}`)
	now := time.Now().Unix()
	header := signTestHeader(t, secret, now, body)

	if _, err := VerifyWebhook(body, header, secret); err != nil {
		t.Fatalf("VerifyWebhook (production entry): %v", err)
	}
}

func TestVerifyWebhook_CanonicalFixtures_AllPass(t *testing.T) {
	t.Parallel()
	// Canonical fixtures shared across the Node, Python, and Go SDKs for
	// Plan 5F cross-SDK contract verification. We sign each fixture with
	// the canonical secret + timestamp and assert it round-trips.
	secret := []byte(testfixtures.CanonicalSecret)
	ts := testfixtures.CanonicalTimestamp
	for name, body := range testfixtures.AllFixtures() {
		name, body := name, body
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			header := signTestHeader(t, secret, ts, body)
			evt, err := VerifyWebhookAt(body, header, secret, time.Unix(ts, 0))
			if err != nil {
				t.Fatalf("verify %s: %v", name, err)
			}
			if string(evt.Type) != name {
				t.Fatalf("type: got %q, want %q", evt.Type, name)
			}
		})
	}
}

func TestVerifyWebhook_RawBytesPreservedAcrossEncoding(t *testing.T) {
	t.Parallel()
	// The signature is over the raw bytes of the body, NOT a re-marshaled
	// or re-encoded version. Servers that re-marshal a JSON payload
	// before signing would produce different bytes — this test asserts
	// we sign and verify the EXACT bytes the customer received.
	secret := []byte("whsec_topsecret_abcdefghijklmnop")
	bodyA := []byte(`{"id":"evt_1","type":"donation.completed"}`)
	bodyB := []byte(`{"id":"evt_1", "type":"donation.completed"}`) // extra space — different bytes
	now := time.Now().Unix()
	header := signTestHeader(t, secret, now, bodyA)

	if _, err := VerifyWebhookAt(bodyA, header, secret, time.Unix(now, 0)); err != nil {
		t.Fatalf("matching body should verify: %v", err)
	}
	if _, err := VerifyWebhookAt(bodyB, header, secret, time.Unix(now, 0)); !errors.Is(err, ErrSignatureMismatch) {
		t.Fatalf("differing-bytes body should fail signature: %v", err)
	}
	// Strings.Trim canary so we know the test isn't passing for the
	// wrong reason — bodyA differs from bodyB by exactly one byte.
	if strings.TrimSpace(string(bodyA)) == strings.TrimSpace(string(bodyB)) {
		t.Fatalf("test bodies are not byte-distinct after trimming whitespace")
	}
}
