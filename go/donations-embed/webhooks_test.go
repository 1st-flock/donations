package donationsembed

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestTestWebhook_QueuesSyntheticEvent(t *testing.T) {
	t.Parallel()
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/embed/webhooks/test" {
			t.Errorf("path: %q", r.URL.Path)
		}
		body, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(body, &got)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"event_id":"evt_test_a1b2c3d4e5f6","queued":true}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL))
	resp, err := c.TestWebhook(context.Background(), EventDonationCompleted)
	if err != nil {
		t.Fatalf("test webhook: %v", err)
	}
	if got["event_type"] != "donation.completed" {
		t.Fatalf("body event_type: %v", got["event_type"])
	}
	if !resp.Queued {
		t.Fatalf("queued: %v", resp.Queued)
	}
	if resp.EventID != "evt_test_a1b2c3d4e5f6" {
		t.Fatalf("event_id: %q", resp.EventID)
	}
}

func TestTestWebhook_EmptyEventType_ValidationError(t *testing.T) {
	t.Parallel()
	c, _ := New("sk_test_x")
	_, err := c.TestWebhook(context.Background(), "")
	var ve *ValidationError
	if !errors.As(err, &ve) {
		t.Fatalf("expected *ValidationError, got %T: %v", err, err)
	}
}

func TestTestWebhook_409_NoEnabledEndpoint(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(409)
		_, _ = w.Write([]byte(`{"code":"conflict","message":"no enabled webhook endpoint configured"}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL), WithRetries(0))
	_, err := c.TestWebhook(context.Background(), EventDonationCompleted)
	var ce *ConflictError
	if !errors.As(err, &ce) {
		t.Fatalf("expected *ConflictError, got %T: %v", err, err)
	}
}

func TestTestWebhook_AcceptsCustomHeaders(t *testing.T) {
	t.Parallel()
	var saw string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		saw = r.Header.Get("X-Test-Tag")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"event_id":"evt_x","queued":true}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL))
	_, err := c.TestWebhook(context.Background(), EventDonationCompleted, WithHeader("X-Test-Tag", "tag-1"))
	if err != nil {
		t.Fatalf("test webhook: %v", err)
	}
	if saw != "tag-1" {
		t.Fatalf("custom header: %q", saw)
	}
}
