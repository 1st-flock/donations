package donationsembed

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestListDonations_RoundTrip(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/embed/donations" {
			t.Errorf("path: %q", r.URL.Path)
		}
		if r.URL.Query().Get("limit") != "25" {
			t.Errorf("limit: %q", r.URL.Query().Get("limit"))
		}
		if r.URL.Query().Get("fund_id") != "fund-uuid" {
			t.Errorf("fund_id: %q", r.URL.Query().Get("fund_id"))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"donations": [
				{
					"id": "8a1b9c4d-1234-4321-9abc-def012345678",
					"confirmation_id": "don_8a1b9c4d",
					"donor_name": "Sam Donor",
					"donor_email": "sam@example.com",
					"gross_amount_cents": 5175,
					"fee_amount_cents": 175,
					"net_amount_cents": 5000,
					"payment_method_type": "card",
					"payment_method_last4": "4242",
					"payment_method_brand": "visa",
					"funds": [{"fund_id":"fund-1","fund_name":"General","amount_cents":5000}],
					"refunded_amount_cents": 0,
					"status": "completed",
					"test_mode": true,
					"created_at": "2026-04-25T18:30:25Z"
				}
			],
			"next_cursor": "next_cur_token"
		}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL))
	page, err := c.ListDonations(context.Background(), &ListDonationsParams{
		Limit:  25,
		FundID: "fund-uuid",
	})
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(page.Donations) != 1 {
		t.Fatalf("donations: %d", len(page.Donations))
	}
	if page.Donations[0].Status != DonationStatusCompleted {
		t.Fatalf("status: %v", page.Donations[0].Status)
	}
	if !page.Donations[0].TestMode {
		t.Fatalf("test_mode: expected true (sandbox row), got false")
	}
	if page.NextCursor == nil || *page.NextCursor != "next_cur_token" {
		t.Fatalf("next_cursor: %v", page.NextCursor)
	}
}

func TestListDonations_NilParams(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// No query string → no '?' on the path.
		if strings.Contains(r.URL.RawQuery, "=") {
			t.Errorf("expected empty query, got %q", r.URL.RawQuery)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"donations":[]}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL))
	page, err := c.ListDonations(context.Background(), nil)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if page.NextCursor != nil {
		t.Fatalf("next_cursor should be nil: %v", page.NextCursor)
	}
}

func TestGetDonation_RoundTrip(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/embed/donations/8a1b9c4d" {
			t.Errorf("path: %q", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"id": "8a1b9c4d",
			"confirmation_id": "don_8a1b9c4d",
			"donor_name": "Sam",
			"donor_email": "sam@example.com",
			"gross_amount_cents": 5175,
			"fee_amount_cents": 175,
			"net_amount_cents": 5000,
			"payment_method_type": "card",
			"payment_method_last4": "4242",
			"funds": [],
			"refunded_amount_cents": 0,
			"status": "completed",
			"test_mode": false,
			"created_at": "2026-04-25T18:30:25Z"
		}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL))
	don, err := c.GetDonation(context.Background(), "8a1b9c4d")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if don.ID != "8a1b9c4d" {
		t.Fatalf("id: %q", don.ID)
	}
	if don.TestMode {
		t.Fatalf("test_mode: expected false (live row), got true")
	}
}

func TestGetDonation_EmptyID_ValidationError(t *testing.T) {
	t.Parallel()
	c, _ := New("sk_test_x")
	_, err := c.GetDonation(context.Background(), "")
	var ve *ValidationError
	if !errors.As(err, &ve) {
		t.Fatalf("expected *ValidationError, got %T: %v", err, err)
	}
}

func TestGetDonation_404_NotFoundError(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(404)
		_, _ = w.Write([]byte(`{"code":"not_found","message":"donation not found"}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL), WithRetries(0))
	_, err := c.GetDonation(context.Background(), "nope")
	var nf *NotFoundError
	if !errors.As(err, &nf) {
		t.Fatalf("expected *NotFoundError, got %T: %v", err, err)
	}
	if nf.Code != "not_found" {
		t.Fatalf("code: %q", nf.Code)
	}
}

func TestRefundDonation_FullRefund_NilParams(t *testing.T) {
	t.Parallel()
	var saw map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/embed/donations/don-1/refund" {
			t.Errorf("path: %q", r.URL.Path)
		}
		if r.Method != http.MethodPost {
			t.Errorf("method: %q", r.Method)
		}
		body, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(body, &saw)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"donation_id": "don-1",
			"refund_amount_cents": 5175,
			"refunded_at": "2026-04-25T18:35:00Z",
			"processor_refund_id": "ref_aaaaaaaa"
		}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL))
	r, err := c.RefundDonation(context.Background(), "don-1", nil)
	if err != nil {
		t.Fatalf("refund: %v", err)
	}
	if r.RefundAmountCents != 5175 {
		t.Fatalf("amount: %d", r.RefundAmountCents)
	}
	// Body must marshal as `{}` (no amount, no reason) for full refund.
	if len(saw) != 0 {
		t.Fatalf("body: expected empty object, got %v", saw)
	}
}

func TestRefundDonation_PartialRefund_WithReason(t *testing.T) {
	t.Parallel()
	var saw map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(body, &saw)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"donation_id": "don-1",
			"refund_amount_cents": 1000,
			"refunded_at": "2026-04-25T18:35:00Z",
			"processor_refund_id": "ref_bbbbbbbb"
		}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL))
	amt := int64(1000)
	reason := "donor adjustment"
	_, err := c.RefundDonation(context.Background(), "don-1", &RefundParams{
		AmountCents: &amt,
		Reason:      &reason,
	}, WithIdempotencyKey("idem-1234"))
	if err != nil {
		t.Fatalf("refund: %v", err)
	}
	if int64(saw["amount_cents"].(float64)) != 1000 {
		t.Fatalf("body amount: %v", saw["amount_cents"])
	}
	if saw["reason"].(string) != "donor adjustment" {
		t.Fatalf("body reason: %v", saw["reason"])
	}
}

func TestRefundDonation_HonoursIdempotencyKey(t *testing.T) {
	t.Parallel()
	var saw string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		saw = r.Header.Get("Idempotency-Key")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"donation_id": "don-1",
			"refund_amount_cents": 5175,
			"refunded_at": "2026-04-25T18:35:00Z",
			"processor_refund_id": "ref_aaaaaaaa"
		}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL))
	_, err := c.RefundDonation(context.Background(), "don-1", nil, WithIdempotencyKey("k-9999"))
	if err != nil {
		t.Fatalf("refund: %v", err)
	}
	if saw != "k-9999" {
		t.Fatalf("idempotency key not forwarded: %q", saw)
	}
}

func TestRefundDonation_502_BadGatewayError(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(502)
		_, _ = w.Write([]byte(`{"code":"processor_error","message":"refund processor error"}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_x", WithBaseURL(srv.URL), WithRetries(0))
	_, err := c.RefundDonation(context.Background(), "don-1", nil)
	var bg *BadGatewayError
	if !errors.As(err, &bg) {
		t.Fatalf("expected *BadGatewayError, got %T: %v", err, err)
	}
}
