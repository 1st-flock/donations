package donationsembed

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestListRecurring_RoundTripWithFilters(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/embed/recurring" {
			t.Errorf("path: %q", r.URL.Path)
		}
		if r.URL.Query().Get("status") != "active" {
			t.Errorf("status: %q", r.URL.Query().Get("status"))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"recurring": [{
				"id": "rec-1",
				"donor_name": "Sam",
				"donor_email": "sam@example.com",
				"amount_cents": 5000,
				"interval": "monthly",
				"interval_count": 1,
				"status": "active",
				"created_at": "2026-04-25T18:30:25Z"
			}],
			"next_cursor": null
		}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL))
	page, err := c.ListRecurring(context.Background(), &ListRecurringParams{Status: RecurringStatusActive})
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(page.Recurring) != 1 {
		t.Fatalf("recurring: %d", len(page.Recurring))
	}
	if page.Recurring[0].Interval != RecurringIntervalMonthly {
		t.Fatalf("interval: %v", page.Recurring[0].Interval)
	}
}

func TestListRecurring_NilParams(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.RawQuery, "=") {
			t.Errorf("expected empty query, got %q", r.URL.RawQuery)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"recurring": []}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL))
	if _, err := c.ListRecurring(context.Background(), nil); err != nil {
		t.Fatalf("list: %v", err)
	}
}

func TestCancelRecurring_FirstCall(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/embed/recurring/rec-1/cancel" {
			t.Errorf("path: %q", r.URL.Path)
		}
		if r.Method != http.MethodPost {
			t.Errorf("method: %q", r.Method)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"rec-1","status":"cancelled"}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL))
	got, err := c.CancelRecurring(context.Background(), "rec-1")
	if err != nil {
		t.Fatalf("cancel: %v", err)
	}
	if got.AlreadyCancelled {
		t.Fatalf("should not be already cancelled on first call")
	}
	if got.Status != RecurringStatusCancelled {
		t.Fatalf("status: %v", got.Status)
	}
}

func TestCancelRecurring_IdempotentReplay(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"rec-1","status":"cancelled","already_cancelled":true}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL))
	got, err := c.CancelRecurring(context.Background(), "rec-1", WithIdempotencyKey("k"))
	if err != nil {
		t.Fatalf("cancel: %v", err)
	}
	if !got.AlreadyCancelled {
		t.Fatalf("expected already_cancelled=true")
	}
}

func TestCancelRecurring_EmptyID_ValidationError(t *testing.T) {
	t.Parallel()
	c, _ := New("sk_test_x")
	_, err := c.CancelRecurring(context.Background(), "")
	var ve *ValidationError
	if !errors.As(err, &ve) {
		t.Fatalf("expected *ValidationError, got %T: %v", err, err)
	}
}

func TestCancelRecurring_404_NotFoundError(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(404)
		_, _ = w.Write([]byte(`{"code":"not_found","message":"recurring not found"}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL), WithRetries(0))
	_, err := c.CancelRecurring(context.Background(), "rec-missing")
	var nf *NotFoundError
	if !errors.As(err, &nf) {
		t.Fatalf("expected *NotFoundError, got %T: %v", err, err)
	}
}
