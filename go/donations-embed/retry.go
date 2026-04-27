package donationsembed

import (
	"bytes"
	"crypto/rand"
	"encoding/binary"
	"io"
	"math"
	"net/http"
	"strconv"
	"time"
)

// retryTransport wraps an http.RoundTripper with exponential backoff +
// jitter for 5xx + 429. Honours Retry-After (seconds or HTTP date) on
// 429 responses; cap is the max attempts including the original request.
//
// The transport buffers the request body once (so it can be replayed
// across attempts) and rewinds it before each retry. Bodies are kept in
// memory — the SDK never streams large bodies, so this is safe.
type retryTransport struct {
	base    http.RoundTripper
	max     int           // max total attempts (1 = no retries)
	min     time.Duration // initial backoff
	maxWait time.Duration // backoff ceiling
	sleep   func(time.Duration)
}

// newRetryTransport returns a retryTransport configured with sensible
// defaults: 4 attempts (3 retries), 200ms initial backoff, 5s ceiling.
// base may be nil — http.DefaultTransport is used in that case.
func newRetryTransport(base http.RoundTripper, retries int) *retryTransport {
	if base == nil {
		base = http.DefaultTransport
	}
	return &retryTransport{
		base:    base,
		max:     retries + 1, // attempts include the original
		min:     200 * time.Millisecond,
		maxWait: 5 * time.Second,
		sleep:   time.Sleep,
	}
}

// RoundTrip implements http.RoundTripper.
func (rt *retryTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	// Buffer the body once so we can rewind it across attempts. Methods
	// that legitimately have a nil body (GET, HEAD, DELETE) skip this.
	var bodyBytes []byte
	if req.Body != nil && req.Body != http.NoBody {
		buf, err := io.ReadAll(req.Body)
		if err != nil {
			return nil, err
		}
		_ = req.Body.Close()
		bodyBytes = buf
	}

	var (
		resp    *http.Response
		lastErr error
	)
	for attempt := 0; attempt < rt.max; attempt++ {
		// Rewind body for this attempt.
		if bodyBytes != nil {
			req.Body = io.NopCloser(bytes.NewReader(bodyBytes))
			req.GetBody = func() (io.ReadCloser, error) {
				return io.NopCloser(bytes.NewReader(bodyBytes)), nil
			}
		}

		resp, lastErr = rt.base.RoundTrip(req)
		if !rt.shouldRetry(resp, lastErr, attempt) {
			return resp, lastErr
		}

		// Drain + close before the next attempt so the connection can be
		// pooled and reused.
		if resp != nil {
			_, _ = io.Copy(io.Discard, resp.Body)
			_ = resp.Body.Close()
		}

		wait := rt.backoff(resp, attempt)
		// Honour the request's context — if the caller cancels mid-wait,
		// surface that immediately.
		select {
		case <-req.Context().Done():
			return nil, req.Context().Err()
		default:
		}
		rt.sleep(wait)
	}
	return resp, lastErr
}

// shouldRetry returns true when the response is retryable AND we have
// attempts remaining.
func (rt *retryTransport) shouldRetry(resp *http.Response, err error, attempt int) bool {
	if attempt >= rt.max-1 {
		return false
	}
	// Network-level error: retry.
	if err != nil {
		return true
	}
	// 5xx or 429: retry.
	if resp.StatusCode == http.StatusTooManyRequests {
		return true
	}
	if resp.StatusCode >= 500 && resp.StatusCode <= 599 {
		return true
	}
	return false
}

// backoff returns the wait duration before the next attempt. For 429
// responses with a Retry-After header we honour the server's value
// exactly (capped at maxWait); otherwise we apply exponential backoff
// with full jitter.
func (rt *retryTransport) backoff(resp *http.Response, attempt int) time.Duration {
	if resp != nil && resp.StatusCode == http.StatusTooManyRequests {
		if d, ok := parseRetryAfter(resp.Header.Get("Retry-After"), time.Now()); ok {
			if d > rt.maxWait {
				return rt.maxWait
			}
			if d < 0 {
				return 0
			}
			return d
		}
	}
	// Exponential backoff with full jitter: random value in [0, 2^attempt * min).
	backoff := rt.min * time.Duration(1<<attempt)
	if backoff > rt.maxWait {
		backoff = rt.maxWait
	}
	return jitter(backoff)
}

// parseRetryAfter parses a Retry-After header value. Per RFC 7231 the
// value may be either an integer second count or an HTTP-date. Returns
// (duration, true) on success; (0, false) on parse failure.
func parseRetryAfter(v string, now time.Time) (time.Duration, bool) {
	if v == "" {
		return 0, false
	}
	if secs, err := strconv.Atoi(v); err == nil {
		return time.Duration(secs) * time.Second, true
	}
	if t, err := http.ParseTime(v); err == nil {
		return t.Sub(now), true
	}
	return 0, false
}

// jitter returns a duration in [0, d) drawn from crypto/rand. We use
// crypto/rand instead of math/rand so production retry timing is not
// influenced by deterministic test seeds in calling code, which would
// produce thundering-herd alignment under load.
func jitter(d time.Duration) time.Duration {
	if d <= 0 {
		return 0
	}
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		// crypto/rand failure is exotic; fall back to half-duration.
		return d / 2
	}
	u := binary.BigEndian.Uint64(b[:])
	// Map u into [0, d) by float-64 multiplication. Range is safe even
	// for very small d because we clamped d to maxWait upstream.
	frac := float64(u) / float64(math.MaxUint64)
	return time.Duration(frac * float64(d))
}
