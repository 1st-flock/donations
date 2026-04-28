package donationsembed

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// DefaultBaseURL is the production API base URL. WithBaseURL overrides
// it for sandbox / staging callers.
const DefaultBaseURL = "https://api.1stflock.com"

// DefaultRetries is the retry budget the default Client uses for
// transient failures (5xx + 429). The total HTTP attempts is
// DefaultRetries + 1.
const DefaultRetries = 3

// DefaultTimeout is the per-request HTTP timeout the default Client uses.
// Calls that need a different timeout should pass a *http.Client through
// WithHTTPClient.
const DefaultTimeout = 30 * time.Second

// Environment is one of "live" or "test", surfaced to callers so they
// can branch on the credential's mode without re-parsing the secret key
// themselves.
type Environment string

const (
	// EnvironmentLive indicates the client was constructed with a
	// production secret key (sk_live_…). All API traffic, NMI charges,
	// Plaid transfers, and webhook deliveries on this client target
	// production.
	EnvironmentLive Environment = "live"
	// EnvironmentTest indicates the client was constructed with a
	// sandbox secret key (sk_test_…). All API traffic, processor
	// activity, and webhook deliveries target the sandbox environment.
	EnvironmentTest Environment = "test"
)

// Client is the entry point for every API call.
//
// Construct with New(apiKey, opts...). The same Client is safe for
// concurrent use across goroutines once constructed; mutating its
// fields after construction is not supported.
type Client struct {
	apiKey      string
	baseURL     string
	environment Environment
	httpc       *http.Client
	userAgent   string
	logger      io.Writer
}

// Option configures a Client at construction time. Apply with New().
type Option func(*clientConfig)

type clientConfig struct {
	baseURL string
	httpc   *http.Client
	retries int
	timeout time.Duration
	logger  io.Writer
}

// WithBaseURL overrides the default API base URL. Useful for sandbox or
// local-network testing. The URL must include scheme and host; trailing
// slashes are trimmed.
func WithBaseURL(url string) Option {
	return func(c *clientConfig) { c.baseURL = strings.TrimRight(url, "/") }
}

// WithHTTPClient injects a fully-configured *http.Client. When supplied,
// WithRetries and WithTimeout are ignored — the caller is expected to
// have wired their own transport and timeout.
func WithHTTPClient(httpc *http.Client) Option {
	return func(c *clientConfig) { c.httpc = httpc }
}

// WithRetries overrides the retry budget for transient failures. Pass 0
// to disable retries; the default is DefaultRetries (3).
func WithRetries(n int) Option {
	return func(c *clientConfig) {
		if n < 0 {
			n = 0
		}
		c.retries = n
	}
}

// WithTimeout overrides the per-request HTTP timeout. The default is
// DefaultTimeout (30s).
func WithTimeout(d time.Duration) Option {
	return func(c *clientConfig) { c.timeout = d }
}

// WithLogger attaches an io.Writer that receives one human-readable line
// per HTTP request, in the form `donationsembed: METHOD URL -> STATUS
// (latency)`. Pass io.Discard or omit to silence logging. Errors writing
// to the logger are dropped.
func WithLogger(w io.Writer) Option {
	return func(c *clientConfig) { c.logger = w }
}

// New constructs a Client. apiKey must be a secret key (sk_live_… or
// sk_test_…); publishable keys (pk_…) and unprefixed strings are
// rejected synchronously.
//
// The default Client uses DefaultBaseURL, DefaultRetries retries, and
// DefaultTimeout. Override any of these with the matching With… option.
//
// The constructor parses the key prefix to surface (*Client).Environment().
// All server-side traffic targets the single API host
// (DefaultBaseURL); the platform routes between live and sandbox
// processors based on the supplied secret key.
func New(apiKey string, opts ...Option) (*Client, error) {
	env, err := environmentFromSecretKey(apiKey)
	if err != nil {
		return nil, err
	}

	cfg := clientConfig{
		baseURL: DefaultBaseURL,
		retries: DefaultRetries,
		timeout: DefaultTimeout,
		logger:  io.Discard,
	}
	for _, o := range opts {
		o(&cfg)
	}

	httpc := cfg.httpc
	if httpc == nil {
		httpc = &http.Client{
			Timeout:   cfg.timeout,
			Transport: newRetryTransport(http.DefaultTransport, cfg.retries),
		}
	}

	return &Client{
		apiKey:      apiKey,
		baseURL:     cfg.baseURL,
		environment: env,
		httpc:       httpc,
		userAgent:   fmt.Sprintf("1stflock-donations-embed/%s go/%s", Version, runtime.Version()),
		logger:      cfg.logger,
	}, nil
}

// Environment returns the resolved environment ("live" or "test")
// derived from the secret key prefix at construction time. Callers can
// use this to branch on credential mode (e.g. for logging or feature
// gating) without re-parsing the key themselves.
func (c *Client) Environment() Environment {
	return c.environment
}

// environmentFromSecretKey parses the secret-key prefix and returns the
// matching Environment. Unprefixed keys, publishable keys (pk_…), and
// empty strings are rejected with a clear error.
func environmentFromSecretKey(apiKey string) (Environment, error) {
	switch {
	case strings.HasPrefix(apiKey, "sk_live_"):
		return EnvironmentLive, nil
	case strings.HasPrefix(apiKey, "sk_test_"):
		return EnvironmentTest, nil
	default:
		return "", errors.New("donationsembed: apiKey must start with sk_live_ or sk_test_")
	}
}

// CallOption tunes a single API call. Pass via the variadic argument on
// methods that accept it (RefundDonation, CancelRecurring, etc.).
type CallOption func(*callConfig)

type callConfig struct {
	idempotencyKey string
	headers        http.Header
}

// WithIdempotencyKey sets the Idempotency-Key header on a single API
// call. Replaying a request with the same key returns the original
// response without performing the action a second time.
func WithIdempotencyKey(key string) CallOption {
	return func(c *callConfig) { c.idempotencyKey = key }
}

// WithHeader appends a custom request header on a single API call. May
// be called multiple times to set multiple headers.
func WithHeader(name, value string) CallOption {
	return func(c *callConfig) {
		if c.headers == nil {
			c.headers = http.Header{}
		}
		c.headers.Add(name, value)
	}
}

// --- Internal request plumbing ---------------------------------------------

// request issues a JSON request to path under the configured base URL,
// applies per-call options, decodes a 2xx response into out (when
// non-nil), and decodes a non-2xx response into a typed *APIError
// subclass.
func (c *Client) request(ctx context.Context, method, path string, body, out any, callOpts ...CallOption) error {
	var (
		bodyReader io.Reader
		bodyBytes  []byte
	)
	if body != nil {
		buf, err := json.Marshal(body)
		if err != nil {
			return fmt.Errorf("donationsembed: marshal request body: %w", err)
		}
		bodyBytes = buf
		bodyReader = bytes.NewReader(buf)
	}

	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, bodyReader)
	if err != nil {
		return fmt.Errorf("donationsembed: build request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+c.apiKey)
	req.Header.Set("User-Agent", c.userAgent)
	req.Header.Set("Accept", "application/json")
	if bodyBytes != nil {
		req.Header.Set("Content-Type", "application/json")
		req.ContentLength = int64(len(bodyBytes))
	}

	cc := callConfig{}
	for _, o := range callOpts {
		o(&cc)
	}
	if cc.idempotencyKey != "" {
		req.Header.Set("Idempotency-Key", cc.idempotencyKey)
	}
	for k, vv := range cc.headers {
		for _, v := range vv {
			req.Header.Add(k, v)
		}
	}

	start := time.Now()
	resp, err := c.httpc.Do(req)
	latency := time.Since(start)
	if err != nil {
		c.logf("donationsembed: %s %s -> transport error (%v) (%v)\n", method, path, err, latency)
		return fmt.Errorf("donationsembed: %s %s: %w", method, path, err)
	}
	defer resp.Body.Close()

	c.logf("donationsembed: %s %s -> %d (%v)\n", method, path, resp.StatusCode, latency)

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return decodeAPIError(resp)
	}
	if out == nil {
		// Drain so the connection can be pooled.
		_, _ = io.Copy(io.Discard, resp.Body)
		return nil
	}
	if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
		return fmt.Errorf("donationsembed: decode response: %w", err)
	}
	return nil
}

func (c *Client) logf(format string, args ...any) {
	if c.logger == nil || c.logger == io.Discard {
		return
	}
	_, _ = fmt.Fprintf(c.logger, format, args...)
}

// errorBody mirrors the spec's Error schema.
type errorBody struct {
	Code    string         `json:"code"`
	Message string         `json:"message"`
	Details map[string]any `json:"details,omitempty"`
}

// decodeAPIError reads the error body, builds the matching typed *Error
// subtype, and returns it as a Go error.
func decodeAPIError(resp *http.Response) error {
	body, _ := io.ReadAll(resp.Body)

	var parsed errorBody
	if len(body) > 0 {
		_ = json.Unmarshal(body, &parsed)
	}

	apiErr := &APIError{
		StatusCode: resp.StatusCode,
		Code:       parsed.Code,
		Message:    parsed.Message,
		Details:    parsed.Details,
		RequestID:  resp.Header.Get("X-Request-Id"),
	}
	if apiErr.Message == "" {
		apiErr.Message = http.StatusText(resp.StatusCode)
	}

	switch resp.StatusCode {
	case http.StatusBadRequest, http.StatusUnprocessableEntity:
		return &ValidationError{APIError: apiErr}
	case http.StatusUnauthorized:
		return &AuthError{APIError: apiErr}
	case http.StatusForbidden:
		return &ForbiddenError{APIError: apiErr}
	case http.StatusNotFound:
		return &NotFoundError{APIError: apiErr}
	case http.StatusConflict:
		return &ConflictError{APIError: apiErr}
	case http.StatusTooManyRequests:
		retryAfter := time.Duration(0)
		if v := resp.Header.Get("Retry-After"); v != "" {
			if d, ok := parseRetryAfter(v, time.Now()); ok && d > 0 {
				retryAfter = d
			}
		}
		return &RateLimitError{APIError: apiErr, RetryAfter: retryAfter}
	case http.StatusBadGateway:
		return &BadGatewayError{APIError: apiErr}
	case http.StatusServiceUnavailable:
		return &ServiceUnavailableError{APIError: apiErr}
	default:
		return apiErr
	}
}

// addQueryParams appends non-empty query parameters to a URL path.
// Returns the path with ?k=v&k=v… appended (only when there is at least
// one non-empty value).
func addQueryParams(path string, params map[string]string) string {
	if len(params) == 0 {
		return path
	}
	parts := make([]string, 0, len(params))
	for k, v := range params {
		if v == "" {
			continue
		}
		parts = append(parts, fmt.Sprintf("%s=%s", k, v))
	}
	if len(parts) == 0 {
		return path
	}
	return path + "?" + strings.Join(parts, "&")
}

// itoa is the strconv shim for query-param formatting; lifted here so
// per-method files don't need to import strconv.
func itoa(n int) string { return strconv.Itoa(n) }
