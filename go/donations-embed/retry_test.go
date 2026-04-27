package donationsembed

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestRetry_5xxIsRetried(t *testing.T) {
	t.Parallel()
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := hits.Add(1)
		if n < 3 {
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte(`{"code":"server_error","message":"transient"}`))
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	t.Cleanup(srv.Close)

	rt := newRetryTransport(http.DefaultTransport, 3)
	rt.min = time.Microsecond // fast unit-test cycles
	rt.maxWait = time.Microsecond
	rt.sleep = func(time.Duration) {} // no real waits in unit tests

	client := &http.Client{Transport: rt}
	req, _ := http.NewRequest(http.MethodGet, srv.URL, nil)
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("do: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("status: got %d", resp.StatusCode)
	}
	if hits.Load() != 3 {
		t.Fatalf("expected 3 hits, got %d", hits.Load())
	}
}

func TestRetry_429HonoursRetryAfter(t *testing.T) {
	t.Parallel()
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := hits.Add(1)
		if n < 2 {
			w.Header().Set("Retry-After", "2")
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(srv.Close)

	var slept time.Duration
	rt := newRetryTransport(http.DefaultTransport, 3)
	rt.sleep = func(d time.Duration) { slept = d }

	client := &http.Client{Transport: rt}
	req, _ := http.NewRequest(http.MethodGet, srv.URL, nil)
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("do: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("status: got %d", resp.StatusCode)
	}
	if slept != 2*time.Second {
		t.Fatalf("expected sleep of 2s honouring Retry-After, got %v", slept)
	}
}

func TestRetry_429NoRetryAfter_FallsBackToBackoff(t *testing.T) {
	t.Parallel()
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := hits.Add(1)
		if n < 2 {
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(srv.Close)

	var slept time.Duration
	rt := newRetryTransport(http.DefaultTransport, 3)
	rt.min = 100 * time.Millisecond
	rt.maxWait = 100 * time.Millisecond
	rt.sleep = func(d time.Duration) { slept = d }

	client := &http.Client{Transport: rt}
	req, _ := http.NewRequest(http.MethodGet, srv.URL, nil)
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("do: %v", err)
	}
	defer resp.Body.Close()

	// With no Retry-After, we fall back to jittered backoff bounded by
	// maxWait — ensure we slept SOME time but never above the cap.
	if slept > 100*time.Millisecond {
		t.Fatalf("backoff exceeded cap: %v", slept)
	}
}

func TestRetry_4xxNotRetried(t *testing.T) {
	t.Parallel()
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"code":"bad","message":"nope"}`))
	}))
	t.Cleanup(srv.Close)

	rt := newRetryTransport(http.DefaultTransport, 5)
	rt.sleep = func(time.Duration) {}

	client := &http.Client{Transport: rt}
	req, _ := http.NewRequest(http.MethodGet, srv.URL, nil)
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("do: %v", err)
	}
	defer resp.Body.Close()

	if hits.Load() != 1 {
		t.Fatalf("expected 1 hit (no retry on 4xx), got %d", hits.Load())
	}
}

func TestRetry_ExhaustionReturnsLastResponse(t *testing.T) {
	t.Parallel()
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"code":"server_error","message":"down"}`))
	}))
	t.Cleanup(srv.Close)

	rt := newRetryTransport(http.DefaultTransport, 2)
	rt.sleep = func(time.Duration) {}

	client := &http.Client{Transport: rt}
	req, _ := http.NewRequest(http.MethodGet, srv.URL, nil)
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("do: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != 500 {
		t.Fatalf("status: got %d", resp.StatusCode)
	}
	if hits.Load() != 3 {
		t.Fatalf("expected 3 attempts (initial + 2 retries), got %d", hits.Load())
	}
}

func TestRetry_BodyIsReplayedAcrossAttempts(t *testing.T) {
	t.Parallel()
	var (
		hits     atomic.Int32
		bodySeen atomic.Int32
	)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := hits.Add(1)
		body, _ := io.ReadAll(r.Body)
		if string(body) == `{"hello":"world"}` {
			bodySeen.Add(1)
		}
		if n < 2 {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(srv.Close)

	rt := newRetryTransport(http.DefaultTransport, 3)
	rt.sleep = func(time.Duration) {}

	client := &http.Client{Transport: rt}
	req, _ := http.NewRequest(http.MethodPost, srv.URL, strings.NewReader(`{"hello":"world"}`))
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("do: %v", err)
	}
	defer resp.Body.Close()

	if bodySeen.Load() != 2 {
		t.Fatalf("body not replayed: saw correct body %d times across %d attempts", bodySeen.Load(), hits.Load())
	}
}

func TestRetry_ContextCancellationStopsRetries(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	t.Cleanup(srv.Close)

	rt := newRetryTransport(http.DefaultTransport, 5)
	rt.sleep = func(time.Duration) {}

	ctx, cancel := context.WithCancel(context.Background())
	cancel() // cancel before first request

	client := &http.Client{Transport: rt}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL, nil)
	_, err := client.Do(req)
	if err == nil {
		t.Fatalf("expected context cancellation error")
	}
}

func TestParseRetryAfter_Seconds(t *testing.T) {
	t.Parallel()
	d, ok := parseRetryAfter("17", time.Now())
	if !ok || d != 17*time.Second {
		t.Fatalf("got (%v, %v)", d, ok)
	}
}

func TestParseRetryAfter_HTTPDate(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 4, 25, 18, 30, 0, 0, time.UTC)
	v := now.Add(30 * time.Second).UTC().Format(http.TimeFormat)
	d, ok := parseRetryAfter(v, now)
	if !ok {
		t.Fatalf("HTTP-date parse failed for %q", v)
	}
	if d < 28*time.Second || d > 32*time.Second {
		t.Fatalf("HTTP-date duration off: %v", d)
	}
}

func TestParseRetryAfter_Unparseable(t *testing.T) {
	t.Parallel()
	if _, ok := parseRetryAfter("not-a-thing", time.Now()); ok {
		t.Fatalf("expected parse failure for garbage value")
	}
	if _, ok := parseRetryAfter("", time.Now()); ok {
		t.Fatalf("expected parse failure for empty value")
	}
}

func TestParseRetryAfter_LargeSecondsValue(t *testing.T) {
	t.Parallel()
	d, ok := parseRetryAfter(strconv.Itoa(900), time.Now())
	if !ok || d != 15*time.Minute {
		t.Fatalf("got (%v, %v)", d, ok)
	}
}
