package donationsembed

import (
	"errors"
	"strings"
	"testing"
	"time"
)

func TestAPIError_Error_FormatsStatusCodeOnly(t *testing.T) {
	t.Parallel()
	e := &APIError{StatusCode: 500, Message: "boom"}
	got := e.Error()
	want := "[500] boom"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestAPIError_Error_IncludesCodeWhenPresent(t *testing.T) {
	t.Parallel()
	e := &APIError{StatusCode: 400, Code: "invalid_cursor", Message: "invalid cursor"}
	got := e.Error()
	want := "[400 invalid_cursor] invalid cursor"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestAPIError_Error_IncludesRequestIDWhenPresent(t *testing.T) {
	t.Parallel()
	e := &APIError{StatusCode: 500, Message: "boom", RequestID: "req_abc"}
	got := e.Error()
	if !strings.Contains(got, "request_id=req_abc") {
		t.Fatalf("missing request id in error message: %q", got)
	}
}

func TestErrorsAs_AuthError(t *testing.T) {
	t.Parallel()
	want := &AuthError{APIError: &APIError{StatusCode: 401, Message: "unauthorized"}}
	var err error = want
	var got *AuthError
	if !errors.As(err, &got) {
		t.Fatalf("errors.As(*AuthError) failed")
	}
	if got.StatusCode != 401 {
		t.Fatalf("status: got %d", got.StatusCode)
	}
	// Unwrap chain reaches *APIError too.
	var api *APIError
	if !errors.As(err, &api) {
		t.Fatalf("errors.As(*APIError) via Unwrap failed")
	}
}

func TestErrorsAs_NotFoundError(t *testing.T) {
	t.Parallel()
	want := &NotFoundError{APIError: &APIError{StatusCode: 404, Code: "not_found", Message: "donation not found"}}
	var err error = want
	var got *NotFoundError
	if !errors.As(err, &got) {
		t.Fatalf("errors.As(*NotFoundError) failed")
	}
	if got.Code != "not_found" {
		t.Fatalf("code: got %q", got.Code)
	}
}

func TestErrorsAs_ValidationError(t *testing.T) {
	t.Parallel()
	want := &ValidationError{APIError: &APIError{
		StatusCode: 422,
		Code:       "validation_error",
		Message:    "amount required",
		Details:    map[string]any{"loc": []any{"body", "amount_cents"}},
	}}
	var err error = want
	var got *ValidationError
	if !errors.As(err, &got) {
		t.Fatalf("errors.As(*ValidationError) failed")
	}
	if got.Details["loc"] == nil {
		t.Fatalf("details lost during wrap")
	}
}

func TestErrorsAs_RateLimitError_RetryAfter(t *testing.T) {
	t.Parallel()
	want := &RateLimitError{
		APIError:   &APIError{StatusCode: 429, Code: "rate_limited", Message: "rate limit exceeded"},
		RetryAfter: 17 * time.Second,
	}
	var err error = want
	var got *RateLimitError
	if !errors.As(err, &got) {
		t.Fatalf("errors.As(*RateLimitError) failed")
	}
	if got.RetryAfter != 17*time.Second {
		t.Fatalf("retry-after: got %v", got.RetryAfter)
	}
	// Reaches *APIError via Unwrap.
	var api *APIError
	if !errors.As(err, &api) {
		t.Fatalf("rate-limit doesn't unwrap to *APIError")
	}
	if api.StatusCode != 429 {
		t.Fatalf("status: got %d", api.StatusCode)
	}
}

func TestErrorsAs_AllConcreteTypes(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name    string
		err     error
		isAuth  bool
		isFor   bool
		isNF    bool
		isVal   bool
		isConf  bool
		isRate  bool
		isBG    bool
		isUnav  bool
		expects int
	}{
		{name: "auth", err: &AuthError{&APIError{StatusCode: 401}}, isAuth: true, expects: 401},
		{name: "forbidden", err: &ForbiddenError{&APIError{StatusCode: 403}}, isFor: true, expects: 403},
		{name: "notfound", err: &NotFoundError{&APIError{StatusCode: 404}}, isNF: true, expects: 404},
		{name: "validation", err: &ValidationError{&APIError{StatusCode: 422}}, isVal: true, expects: 422},
		{name: "conflict", err: &ConflictError{&APIError{StatusCode: 409}}, isConf: true, expects: 409},
		{name: "rate", err: &RateLimitError{APIError: &APIError{StatusCode: 429}}, isRate: true, expects: 429},
		{name: "badgateway", err: &BadGatewayError{&APIError{StatusCode: 502}}, isBG: true, expects: 502},
		{name: "unavailable", err: &ServiceUnavailableError{&APIError{StatusCode: 503}}, isUnav: true, expects: 503},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			var ae *AuthError
			var fe *ForbiddenError
			var nf *NotFoundError
			var ve *ValidationError
			var ce *ConflictError
			var re *RateLimitError
			var bg *BadGatewayError
			var sa *ServiceUnavailableError
			if errors.As(tc.err, &ae) != tc.isAuth {
				t.Fatalf("AuthError mismatch")
			}
			if errors.As(tc.err, &fe) != tc.isFor {
				t.Fatalf("ForbiddenError mismatch")
			}
			if errors.As(tc.err, &nf) != tc.isNF {
				t.Fatalf("NotFoundError mismatch")
			}
			if errors.As(tc.err, &ve) != tc.isVal {
				t.Fatalf("ValidationError mismatch")
			}
			if errors.As(tc.err, &ce) != tc.isConf {
				t.Fatalf("ConflictError mismatch")
			}
			if errors.As(tc.err, &re) != tc.isRate {
				t.Fatalf("RateLimitError mismatch")
			}
			if errors.As(tc.err, &bg) != tc.isBG {
				t.Fatalf("BadGatewayError mismatch")
			}
			if errors.As(tc.err, &sa) != tc.isUnav {
				t.Fatalf("ServiceUnavailableError mismatch")
			}
			// Always reaches base *APIError via Unwrap.
			var api *APIError
			if !errors.As(tc.err, &api) {
				t.Fatalf("does not unwrap to *APIError")
			}
			if api.StatusCode != tc.expects {
				t.Fatalf("status code: got %d, want %d", api.StatusCode, tc.expects)
			}
		})
	}
}

func TestSentinelWebhookErrors_AreDistinct(t *testing.T) {
	t.Parallel()
	if errors.Is(ErrSignatureMismatch, ErrTimestampOutOfRange) {
		t.Fatalf("mismatch and timestamp errors should be distinct")
	}
	if errors.Is(ErrSignatureMalformed, ErrSignatureMismatch) {
		t.Fatalf("malformed and mismatch errors should be distinct")
	}
}
