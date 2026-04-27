package donationsembed

import (
	"context"
	"net/http"
	"strings"
)

// WebhookTestRequest is the body for TestWebhook.
type WebhookTestRequest struct {
	EventType EventType `json:"event_type"`
}

// WebhookTestResponse is the body returned from TestWebhook.
type WebhookTestResponse struct {
	// EventID is the synthetic event ID; matches the Flock-Event-Id
	// header on the inbound delivery.
	EventID string `json:"event_id"`
	Queued  bool   `json:"queued"`
}

// TestWebhook fires a synthetic event of the requested type at the
// organization's enabled webhook endpoint. The payload's
// data.object.synthetic flag is true so customer code can branch on it
// and skip downstream processing during integration testing.
func (c *Client) TestWebhook(ctx context.Context, eventType EventType, opts ...CallOption) (*WebhookTestResponse, error) {
	if strings.TrimSpace(string(eventType)) == "" {
		return nil, &ValidationError{APIError: &APIError{
			StatusCode: http.StatusBadRequest,
			Code:       "invalid_argument",
			Message:    "eventType is required",
		}}
	}
	body := WebhookTestRequest{EventType: eventType}
	var out WebhookTestResponse
	if err := c.request(ctx, http.MethodPost, "/v1/embed/webhooks/test", body, &out, opts...); err != nil {
		return nil, err
	}
	return &out, nil
}
