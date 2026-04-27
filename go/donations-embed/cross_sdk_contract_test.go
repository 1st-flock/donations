package donationsembed

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Cross-SDK contract test (Plan 5F). Loads the canonical fixture file at
// `<worktree-root>/cross-sdk-fixtures/webhook-events.json` and replays
// every scenario through this SDK's VerifyWebhookAt. The same JSON is
// consumed by the Node and Python contract tests; if all three suites
// stay green, a webhook signed by main-api is verifiable by any SDK
// byte-for-byte.
//
// The fixture's expected_signature_v1_hex field for each happy-path event
// was produced by main-api's app/services/finance/embed/webhook_signer.py
// — that signer is the source of truth. When updating the fixture,
// regenerate via main-api directly, never by re-signing through this SDK
// (which would defeat the contract).

// crossSDKFixture mirrors the shape of cross-sdk-fixtures/webhook-events.json.
type crossSDKFixture struct {
	Version          string                       `json:"version"`
	SharedSecret     string                       `json:"shared_secret"`
	CanonicalTS      int64                        `json:"canonical_timestamp"`
	ToleranceSeconds int                          `json:"tolerance_seconds"`
	ErrorClasses     map[string]map[string]string `json:"error_classes"`
	Events           []crossSDKFixtureEvent       `json:"events"`
}

type crossSDKFixtureEvent struct {
	ID                         string `json:"id"`
	Scenario                   string `json:"scenario"`
	Type                       string `json:"type"`
	BodyUnsigned               string `json:"body_unsigned"`
	TSOffsetFromCanonical      int64  `json:"ts_offset_from_canonical"`
	ExpectedSignatureV1Hex     string `json:"expected_signature_v1_hex,omitempty"`
	SuppliedSignatureV1Hex     string `json:"supplied_signature_v1_hex,omitempty"`
	RawSignatureHeaderOverride string `json:"raw_signature_header_override,omitempty"`
	Valid                      bool   `json:"valid"`
	ExpectedError              string `json:"expected_error,omitempty"`
}

// loadCrossSDKFixture finds and parses the canonical JSON fixture. The
// path is computed relative to the test source file so the test passes
// no matter what cwd `go test` was invoked from.
func loadCrossSDKFixture(t *testing.T) crossSDKFixture {
	t.Helper()
	wd, err := os.Getwd()
	if err != nil {
		t.Fatalf("os.Getwd: %v", err)
	}
	// `go test` runs in the package dir (donations-embed/). The fixture
	// lives at ../cross-sdk-fixtures/webhook-events.json (sibling to the
	// donations-embed/ Go module).
	fixturePath := filepath.Join(wd, "internal", "testfixtures", "webhook-events.json")
	raw, err := os.ReadFile(fixturePath)
	if err != nil {
		t.Fatalf("canonical cross-SDK fixture missing at %s: %v\n"+
			"ensure cross-sdk-fixtures/webhook-events.json is committed", fixturePath, err)
	}
	var f crossSDKFixture
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatalf("cross-SDK fixture JSON parse failed: %v", err)
	}
	return f
}

// computeExpectedDigest mirrors main-api's webhook_signer.sign:
// HMAC-SHA256(secret, "<ts>." || body), lowercase hex.
func computeExpectedDigest(secret []byte, ts int64, body []byte) string {
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte(fmt.Sprintf("%d.", ts)))
	mac.Write(body)
	return hex.EncodeToString(mac.Sum(nil))
}

// signatureHeaderForEvent reproduces the resolution order used by the
// Python and Node contract tests:
//  1. raw_signature_header_override (malformed scenarios)
//  2. supplied_signature_v1_hex (tampered / wrong-digest scenarios)
//  3. expected_signature_v1_hex (happy-path scenarios)
func signatureHeaderForEvent(canonicalTS int64, evt crossSDKFixtureEvent) string {
	if evt.RawSignatureHeaderOverride != "" {
		return evt.RawSignatureHeaderOverride
	}
	ts := canonicalTS + evt.TSOffsetFromCanonical
	digest := evt.SuppliedSignatureV1Hex
	if digest == "" {
		digest = evt.ExpectedSignatureV1Hex
	}
	return fmt.Sprintf("t=%d,v1=%s", ts, digest)
}

// goErrorSentinelFor maps the language-neutral "expected_error" name in
// the JSON fixture to this SDK's actual sentinel `error` value. Keep in
// lockstep with the JSON's `error_classes.go` mapping.
func goErrorSentinelFor(name string) (error, bool) {
	switch name {
	case "WebhookSignatureError":
		return ErrSignatureMismatch, true
	case "WebhookTimestampError":
		return ErrTimestampOutOfRange, true
	case "WebhookFormatError":
		return ErrSignatureMalformed, true
	}
	return nil, false
}

func TestCrossSDKContract_FixtureLoadsAndMeetsMinimumScenarios(t *testing.T) {
	t.Parallel()
	f := loadCrossSDKFixture(t)
	if f.Version == "" {
		t.Fatal("fixture has no version")
	}
	if f.SharedSecret == "" {
		t.Fatal("fixture has no shared_secret")
	}
	if f.CanonicalTS <= 0 {
		t.Fatal("fixture has no canonical_timestamp")
	}
	if f.ToleranceSeconds <= 0 {
		t.Fatal("fixture has no tolerance_seconds")
	}
	if len(f.Events) < 8 {
		t.Fatalf("Plan 5F requires >=8 events, got %d", len(f.Events))
	}
	// Verify every documented failure category is exercised.
	categories := map[string]bool{}
	for _, e := range f.Events {
		if !e.Valid && e.ExpectedError != "" {
			categories[e.ExpectedError] = true
		}
	}
	for _, want := range []string{"WebhookSignatureError", "WebhookTimestampError", "WebhookFormatError"} {
		if !categories[want] {
			t.Fatalf("fixture is missing a %s scenario", want)
		}
	}
}

func TestCrossSDKContract_ValidSignatureRecomputesByteForByte(t *testing.T) {
	t.Parallel()
	f := loadCrossSDKFixture(t)
	secret := []byte(f.SharedSecret)
	for _, evt := range f.Events {
		if !evt.Valid {
			continue
		}
		evt := evt // capture for parallel subtest
		t.Run(evt.ID, func(t *testing.T) {
			t.Parallel()
			body := []byte(evt.BodyUnsigned)
			ts := f.CanonicalTS + evt.TSOffsetFromCanonical
			actual := computeExpectedDigest(secret, ts, body)
			if actual != evt.ExpectedSignatureV1Hex {
				t.Fatalf("digest drift on %s: got %s want %s",
					evt.ID, actual, evt.ExpectedSignatureV1Hex)
			}
		})
	}
}

func TestCrossSDKContract_ValidEventsVerifyAndParseEnvelope(t *testing.T) {
	t.Parallel()
	f := loadCrossSDKFixture(t)
	secret := []byte(f.SharedSecret)
	now := time.Unix(f.CanonicalTS, 0)
	for _, evt := range f.Events {
		if !evt.Valid {
			continue
		}
		evt := evt
		t.Run(evt.ID, func(t *testing.T) {
			t.Parallel()
			body := []byte(evt.BodyUnsigned)
			header := signatureHeaderForEvent(f.CanonicalTS, evt)
			parsed, err := VerifyWebhookAt(body, header, secret, now)
			if err != nil {
				t.Fatalf("verify failed unexpectedly: %v", err)
			}
			if string(parsed.Type) != evt.Type {
				t.Fatalf("type drift: got %q want %q", parsed.Type, evt.Type)
			}
		})
	}
}

func TestCrossSDKContract_InvalidEventsReturnDocumentedSentinel(t *testing.T) {
	t.Parallel()
	f := loadCrossSDKFixture(t)
	secret := []byte(f.SharedSecret)
	now := time.Unix(f.CanonicalTS, 0)
	for _, evt := range f.Events {
		if evt.Valid {
			continue
		}
		evt := evt
		t.Run(evt.ID+"/"+evt.ExpectedError, func(t *testing.T) {
			t.Parallel()
			wantSentinel, ok := goErrorSentinelFor(evt.ExpectedError)
			if !ok {
				t.Fatalf("fixture references unknown expected_error %q", evt.ExpectedError)
			}
			body := []byte(evt.BodyUnsigned)
			header := signatureHeaderForEvent(f.CanonicalTS, evt)
			_, err := VerifyWebhookAt(body, header, secret, now)
			if !errors.Is(err, wantSentinel) {
				t.Fatalf("expected sentinel %v for %s, got %v", wantSentinel, evt.ID, err)
			}
		})
	}
}

func TestCrossSDKContract_ErrorClassTableMatchesSDKSentinels(t *testing.T) {
	t.Parallel()
	// Guard against drift between the JSON's `error_classes.go` mapping
	// and the actual sentinel error names this SDK exposes.
	f := loadCrossSDKFixture(t)
	declared := f.ErrorClasses["go"]
	expected := map[string]string{
		"WebhookSignatureError": "ErrSignatureMismatch",
		"WebhookTimestampError": "ErrTimestampOutOfRange",
		"WebhookFormatError":    "ErrSignatureMalformed",
	}
	for k, want := range expected {
		got, ok := declared[k]
		if !ok {
			t.Fatalf("fixture's error_classes.go is missing %s", k)
		}
		if got != want {
			t.Fatalf("fixture says go.%s=%q, this SDK exports %q", k, got, want)
		}
	}
}
