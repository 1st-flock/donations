package donationsembed

import (
	"context"
	"net/http"
	"strings"
)

// Recurring is a server-side recurring schedule record.
type Recurring struct {
	ID             string            `json:"id"`
	DonorName      string            `json:"donor_name"`
	DonorEmail     string            `json:"donor_email"`
	AmountCents    int64             `json:"amount_cents"`
	Interval       RecurringInterval `json:"interval"`
	IntervalCount  int               `json:"interval_count"`
	Status         RecurringStatus   `json:"status"`
	NextChargeDate *string           `json:"next_charge_date,omitempty"` // YYYY-MM-DD
	CreatedAt      string            `json:"created_at"`
}

// RecurringList is the paginated response for ListRecurring.
type RecurringList struct {
	Recurring  []Recurring `json:"recurring"`
	NextCursor *string     `json:"next_cursor,omitempty"`
}

// ListRecurringParams scopes a ListRecurring call.
type ListRecurringParams struct {
	// Cursor is an opaque page token. Empty selects the first page.
	Cursor string
	// Limit caps the page size. Server clamps to [1, 200]; default 50.
	Limit int
	// Status, when set, filters by SDK-canonical recurring status.
	Status RecurringStatus
}

// ListRecurring returns one page of recurring schedules, ordered by
// (created_at DESC, id DESC).
func (c *Client) ListRecurring(ctx context.Context, params *ListRecurringParams) (*RecurringList, error) {
	q := map[string]string{}
	if params != nil {
		if params.Cursor != "" {
			q["cursor"] = params.Cursor
		}
		if params.Limit > 0 {
			q["limit"] = itoa(params.Limit)
		}
		if params.Status != "" {
			q["status"] = string(params.Status)
		}
	}
	path := addQueryParams("/v1/embed/recurring", q)

	var out RecurringList
	if err := c.request(ctx, http.MethodGet, path, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// RecurringCancelResponse is the body returned from CancelRecurring.
type RecurringCancelResponse struct {
	ID     string          `json:"id"`
	Status RecurringStatus `json:"status"`
	// AlreadyCancelled is true when the schedule was already cancelled
	// before this call. Idempotent replay surfaces here.
	AlreadyCancelled bool `json:"already_cancelled,omitempty"`
}

// CancelRecurring cancels the recurring schedule on the gateway and
// marks it cancelled. Idempotent: a second call returns
// AlreadyCancelled=true without re-emitting a webhook event.
func (c *Client) CancelRecurring(ctx context.Context, recurringID string, opts ...CallOption) (*RecurringCancelResponse, error) {
	if strings.TrimSpace(recurringID) == "" {
		return nil, &ValidationError{APIError: &APIError{
			StatusCode: http.StatusBadRequest,
			Code:       "invalid_argument",
			Message:    "recurringID is required",
		}}
	}
	path := "/v1/embed/recurring/" + recurringID + "/cancel"
	var out RecurringCancelResponse
	if err := c.request(ctx, http.MethodPost, path, nil, &out, opts...); err != nil {
		return nil, err
	}
	return &out, nil
}
