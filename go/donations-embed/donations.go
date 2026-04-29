package donationsembed

import (
	"context"
	"net/http"
	"strings"
)

// FundAllocation is one fund's share of a donation.
type FundAllocation struct {
	FundID      string `json:"fund_id"`
	FundName    string `json:"fund_name"`
	AmountCents int64  `json:"amount_cents"`
}

// Donation is a server-side donation record. Same field set returned by
// GET /v1/embed/donations and GET /v1/embed/donations/{id}.
//
// All amounts are integer cents. CreatedAt is an RFC 3339 timestamp.
type Donation struct {
	ID                  string            `json:"id"`
	ConfirmationID      string            `json:"confirmation_id"`
	DonorName           string            `json:"donor_name"`
	DonorEmail          string            `json:"donor_email"`
	GrossAmountCents    int64             `json:"gross_amount_cents"`
	FeeAmountCents      int64             `json:"fee_amount_cents"`
	NetAmountCents      int64             `json:"net_amount_cents"`
	PaymentMethodType   PaymentMethodType `json:"payment_method_type"`
	PaymentMethodLast4  string            `json:"payment_method_last4"`
	PaymentMethodBrand  *string           `json:"payment_method_brand,omitempty"`
	Funds               []FundAllocation  `json:"funds"`
	RecurringID         *string           `json:"recurring_id,omitempty"`
	RefundedAmountCents int64             `json:"refunded_amount_cents"`
	Status              DonationStatus    `json:"status"`
	// TestMode is true when the donation was created via a sandbox key
	// pair (pk_test_* / sk_test_*); false for live-key donations. It is
	// the inverse of the live_mode flag on webhook envelopes — the value
	// is the inverse so caller code can branch on a single test-mode
	// boolean. Resolved server-side from the authenticating sk's
	// environment column at request time.
	TestMode  bool   `json:"test_mode"`
	CreatedAt string `json:"created_at"`
}

// DonationList is the paginated response for ListDonations.
type DonationList struct {
	Donations  []Donation `json:"donations"`
	NextCursor *string    `json:"next_cursor,omitempty"`
}

// ListDonationsParams scopes a ListDonations call. All fields are
// optional; the zero value yields the most recent page at the default
// page size.
type ListDonationsParams struct {
	// Cursor is an opaque page token returned from a previous call's
	// NextCursor. Empty selects the first page.
	Cursor string
	// Limit caps the page size. Server clamps to [1, 200]; default 50.
	Limit int
	// FundID, when set, filters to donations with at least one
	// allocation to this fund.
	FundID string
	// DonorEmail, when set, filters to donations from a specific donor
	// email address.
	DonorEmail string
}

// ListDonations returns one page of donations for the authenticated
// organization, ordered by (created_at DESC, id DESC). Page size is
// capped at 200. Use the NextCursor field of the response in the next
// call's Cursor parameter.
func (c *Client) ListDonations(ctx context.Context, params *ListDonationsParams) (*DonationList, error) {
	q := map[string]string{}
	if params != nil {
		if params.Cursor != "" {
			q["cursor"] = params.Cursor
		}
		if params.Limit > 0 {
			q["limit"] = itoa(params.Limit)
		}
		if params.FundID != "" {
			q["fund_id"] = params.FundID
		}
		if params.DonorEmail != "" {
			q["donor_email"] = params.DonorEmail
		}
	}
	path := addQueryParams("/v1/embed/donations", q)

	var out DonationList
	if err := c.request(ctx, http.MethodGet, path, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetDonation returns the full donation record by ID. Cross-organization
// access deliberately collapses to 404 — the response cannot be used to
// confirm whether a UUID belongs to another tenant.
func (c *Client) GetDonation(ctx context.Context, donationID string) (*Donation, error) {
	if strings.TrimSpace(donationID) == "" {
		return nil, &ValidationError{APIError: &APIError{
			StatusCode: http.StatusBadRequest,
			Code:       "invalid_argument",
			Message:    "donationID is required",
		}}
	}
	path := "/v1/embed/donations/" + donationID
	var out Donation
	if err := c.request(ctx, http.MethodGet, path, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// RefundParams is the body for RefundDonation. Both fields are optional;
// the zero value (nil) issues a full refund with no reason.
type RefundParams struct {
	// AmountCents is the partial refund amount. Omit (nil) for a full
	// refund.
	AmountCents *int64 `json:"amount_cents,omitempty"`
	// Reason is a free-text explanation, max 500 chars. Optional.
	Reason *string `json:"reason,omitempty"`
}

// RefundResponse is the body returned from RefundDonation.
type RefundResponse struct {
	DonationID        string `json:"donation_id"`
	RefundAmountCents int64  `json:"refund_amount_cents"`
	RefundedAt        string `json:"refunded_at"`
	// ProcessorRefundID is a vendor-neutral refund identifier.
	ProcessorRefundID string `json:"processor_refund_id"`
}

// RefundDonation issues a full or partial refund. Idempotent: a second
// call against an already-refunded donation returns the existing refund
// record without contacting the gateway again. Pass WithIdempotencyKey
// to dedupe retries originating on the customer's side.
//
// params may be nil for a full refund with no reason.
func (c *Client) RefundDonation(ctx context.Context, donationID string, params *RefundParams, opts ...CallOption) (*RefundResponse, error) {
	if strings.TrimSpace(donationID) == "" {
		return nil, &ValidationError{APIError: &APIError{
			StatusCode: http.StatusBadRequest,
			Code:       "invalid_argument",
			Message:    "donationID is required",
		}}
	}
	body := params
	if body == nil {
		body = &RefundParams{}
	}
	path := "/v1/embed/donations/" + donationID + "/refund"
	var out RefundResponse
	if err := c.request(ctx, http.MethodPost, path, body, &out, opts...); err != nil {
		return nil, err
	}
	return &out, nil
}
