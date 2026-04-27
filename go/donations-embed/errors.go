package donationsembed

import (
	"errors"
	"fmt"
	"time"
)

// APIError is the base error returned for any non-2xx HTTP response.
//
// Concrete subtypes embed *APIError and add status-specific fields:
// see *AuthError, *NotFoundError, *ForbiddenError, *ValidationError,
// *ConflictError, *RateLimitError, *BadGatewayError, *ServiceUnavailableError.
//
// Pivot on the typed subclass via errors.As, never on the status code:
//
//	var ve *donationsembed.ValidationError
//	if errors.As(err, &ve) {
//	    log.Printf("validation failed: %v", ve.Details)
//	}
type APIError struct {
	// StatusCode is the HTTP status returned by the server.
	StatusCode int
	// Code is the stable, machine-readable identifier from the response
	// body (e.g. "invalid_cursor"). Empty when the body lacked one.
	Code string
	// Message is the human-readable description from the response body.
	Message string
	// Details is the optional, error-specific extra data block from the
	// response body. nil when the body did not carry one.
	Details map[string]any
	// RequestID is the server-issued correlation ID from the
	// X-Request-Id response header. Useful when filing support tickets.
	RequestID string
}

// Error implements error.
func (e *APIError) Error() string {
	prefix := fmt.Sprintf("[%d]", e.StatusCode)
	if e.Code != "" {
		prefix = fmt.Sprintf("[%d %s]", e.StatusCode, e.Code)
	}
	if e.RequestID != "" {
		return fmt.Sprintf("%s %s (request_id=%s)", prefix, e.Message, e.RequestID)
	}
	return fmt.Sprintf("%s %s", prefix, e.Message)
}

// AuthError indicates a 401 Unauthorized response. Common causes: revoked
// secret key, malformed bearer token, or the key was issued for a different
// environment (test vs. live) than the URL being called.
type AuthError struct{ *APIError }

// Unwrap exposes the embedded *APIError so errors.As(err, &APIError) works.
func (e *AuthError) Unwrap() error { return e.APIError }

// ForbiddenError indicates a 403 Forbidden response. Common causes: the
// secret key has been frozen by automatic protection, the caller's RBAC
// scope is insufficient, or the action is disabled for the organization.
type ForbiddenError struct{ *APIError }

// Unwrap exposes the embedded *APIError so errors.As(err, &APIError) works.
func (e *ForbiddenError) Unwrap() error { return e.APIError }

// NotFoundError indicates a 404 Not Found response. Cross-organization
// lookups deliberately collapse to 404 to avoid confirming that an object
// exists in another tenant.
type NotFoundError struct{ *APIError }

// Unwrap exposes the embedded *APIError so errors.As(err, &APIError) works.
func (e *NotFoundError) Unwrap() error { return e.APIError }

// ValidationError indicates a 400 Bad Request or 422 Unprocessable Entity
// response. Inspect Details["loc"] for the offending field path.
type ValidationError struct{ *APIError }

// Unwrap exposes the embedded *APIError so errors.As(err, &APIError) works.
func (e *ValidationError) Unwrap() error { return e.APIError }

// ConflictError indicates a 409 Conflict response. Common causes:
// attempting to refund a donation that is already fully refunded, or
// cancelling a recurring schedule whose state forbids the transition.
type ConflictError struct{ *APIError }

// Unwrap exposes the embedded *APIError so errors.As(err, &APIError) works.
func (e *ConflictError) Unwrap() error { return e.APIError }

// RateLimitError indicates a 429 Too Many Requests response. The caller
// should wait RetryAfter before retrying. The default retry middleware
// honours Retry-After automatically.
type RateLimitError struct {
	*APIError
	// RetryAfter is parsed from the Retry-After response header. Zero
	// when the server omitted the header.
	RetryAfter time.Duration
}

// Unwrap exposes the embedded *APIError so errors.As(err, &APIError) works.
func (e *RateLimitError) Unwrap() error { return e.APIError }

// BadGatewayError indicates a 502 Bad Gateway response. The original
// request is safe to retry — it has not been performed.
type BadGatewayError struct{ *APIError }

// Unwrap exposes the embedded *APIError so errors.As(err, &APIError) works.
func (e *BadGatewayError) Unwrap() error { return e.APIError }

// ServiceUnavailableError indicates a 503 Service Unavailable response.
type ServiceUnavailableError struct{ *APIError }

// Unwrap exposes the embedded *APIError so errors.As(err, &APIError) works.
func (e *ServiceUnavailableError) Unwrap() error { return e.APIError }

// --- Webhook verification errors --------------------------------------------

// ErrSignatureMismatch is returned by VerifyWebhook when no v1=… digest
// in the header matches the expected HMAC over <ts>.<body>.
var ErrSignatureMismatch = errors.New("donationsembed: webhook signature mismatch")

// ErrTimestampOutOfRange is returned by VerifyWebhook when the t=… in the
// signature header is more than 5 minutes off from the current wall-clock.
// This is a replay-prevention check; treat it as a verification failure.
var ErrTimestampOutOfRange = errors.New("donationsembed: webhook timestamp out of tolerance window")

// ErrSignatureMalformed is returned by VerifyWebhook when the signature
// header is structurally malformed (missing t=, no v1=, non-integer
// timestamp, etc.). The request did not parse as a signed delivery.
var ErrSignatureMalformed = errors.New("donationsembed: webhook signature header malformed")
