package donationsembed

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestNew_RejectsMissingPrefix(t *testing.T) {
	t.Parallel()
	if _, err := New("not-a-key"); err == nil {
		t.Fatalf("expected error for unprefixed key")
	}
	if _, err := New(""); err == nil {
		t.Fatalf("expected error for empty key")
	}
	if _, err := New("pk_live_should_be_secret"); err == nil {
		t.Fatalf("expected error for publishable key")
	}
}

func TestNew_AcceptsLiveAndTestKeys(t *testing.T) {
	t.Parallel()
	for _, k := range []string{"sk_live_abc", "sk_test_xyz"} {
		c, err := New(k)
		if err != nil {
			t.Fatalf("New(%q): %v", k, err)
		}
		if c == nil {
			t.Fatalf("nil client for %q", k)
		}
	}
}

func TestNew_ResolvesEnvironmentFromKeyPrefix(t *testing.T) {
	t.Parallel()
	cases := []struct {
		apiKey string
		want   Environment
	}{
		{"sk_live_abc123", EnvironmentLive},
		{"sk_test_xyz789", EnvironmentTest},
	}
	for _, tc := range cases {
		tc := tc
		t.Run(string(tc.want), func(t *testing.T) {
			t.Parallel()
			c, err := New(tc.apiKey)
			if err != nil {
				t.Fatalf("New(%q): %v", tc.apiKey, err)
			}
			if got := c.Environment(); got != tc.want {
				t.Fatalf("Environment(): got %q want %q", got, tc.want)
			}
		})
	}
}

func TestNew_RejectsAllNonSecretPrefixes(t *testing.T) {
	t.Parallel()
	cases := []string{
		"",
		"not-a-key",
		"pk_live_xxx",
		"pk_test_xxx",
		"sk_unknown_xxx",
		"sk_live", // missing trailing underscore
		"SK_LIVE_xxx",
	}
	for _, k := range cases {
		k := k
		t.Run(k, func(t *testing.T) {
			t.Parallel()
			if _, err := New(k); err == nil {
				t.Fatalf("New(%q): expected error", k)
			}
		})
	}
}

func TestEnvironment_BaseURLUnaffectedByEnvironment(t *testing.T) {
	// The Go SDK is server-side: live and test keys both target the
	// single API host (api.1stflock.com). The platform routes between
	// live and sandbox processors based on the supplied secret key.
	t.Parallel()
	live, err := New("sk_live_abc")
	if err != nil {
		t.Fatalf("live: %v", err)
	}
	test, err := New("sk_test_xyz")
	if err != nil {
		t.Fatalf("test: %v", err)
	}
	if live.baseURL != DefaultBaseURL {
		t.Fatalf("live baseURL: got %q want %q", live.baseURL, DefaultBaseURL)
	}
	if test.baseURL != DefaultBaseURL {
		t.Fatalf("test baseURL: got %q want %q", test.baseURL, DefaultBaseURL)
	}
	if live.baseURL != test.baseURL {
		t.Fatalf("live and test SDKs must share the API host")
	}
}

func TestNew_DefaultBaseURLAndUserAgent(t *testing.T) {
	t.Parallel()
	c, err := New("sk_test_x")
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	if c.baseURL != DefaultBaseURL {
		t.Fatalf("baseURL: got %q want %q", c.baseURL, DefaultBaseURL)
	}
	if !strings.Contains(c.userAgent, "1stflock-donations-embed/") {
		t.Fatalf("user-agent: got %q", c.userAgent)
	}
	if !strings.Contains(c.userAgent, "go/") {
		t.Fatalf("user-agent missing runtime: %q", c.userAgent)
	}
}

func TestNew_OptionsAreApplied(t *testing.T) {
	t.Parallel()
	logBuf := &bytes.Buffer{}
	httpc := &http.Client{Timeout: 7 * time.Second}
	c, err := New(
		"sk_test_x",
		WithBaseURL("https://api.sandbox.1stflock.com/"), // trailing slash trimmed
		WithHTTPClient(httpc),
		WithLogger(logBuf),
		WithRetries(7),
		WithTimeout(99*time.Second),
	)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	if c.baseURL != "https://api.sandbox.1stflock.com" {
		t.Fatalf("baseURL not trimmed: %q", c.baseURL)
	}
	// WithHTTPClient bypasses retries / timeout — supplied client wins.
	if c.httpc != httpc {
		t.Fatalf("WithHTTPClient ignored")
	}
	if c.logger != logBuf {
		t.Fatalf("WithLogger ignored")
	}
}

func TestRequest_AttachesAuthAndUserAgent(t *testing.T) {
	t.Parallel()
	var sawAuth, sawUA, sawAccept string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawAuth = r.Header.Get("Authorization")
		sawUA = r.Header.Get("User-Agent")
		sawAccept = r.Header.Get("Accept")
		w.WriteHeader(200)
		_, _ = w.Write([]byte(`{}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_abc", WithBaseURL(srv.URL))
	if err := c.request(context.Background(), http.MethodGet, "/v1/anything", nil, nil); err != nil {
		t.Fatalf("request: %v", err)
	}
	if sawAuth != "Bearer sk_test_abc" {
		t.Fatalf("auth header: %q", sawAuth)
	}
	if !strings.HasPrefix(sawUA, "1stflock-donations-embed/") {
		t.Fatalf("user-agent header: %q", sawUA)
	}
	if sawAccept != "application/json" {
		t.Fatalf("accept header: %q", sawAccept)
	}
}

func TestRequest_AttachesIdempotencyKey(t *testing.T) {
	t.Parallel()
	var saw string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		saw = r.Header.Get("Idempotency-Key")
		w.WriteHeader(200)
		_, _ = w.Write([]byte(`{}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_abc", WithBaseURL(srv.URL))
	err := c.request(context.Background(), http.MethodPost, "/v1/anything",
		map[string]any{"k": "v"}, nil,
		WithIdempotencyKey("idem-1234"),
	)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	if saw != "idem-1234" {
		t.Fatalf("idempotency-key header: %q", saw)
	}
}

func TestRequest_AttachesCustomHeaders(t *testing.T) {
	t.Parallel()
	var x1, x2 string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		x1 = r.Header.Get("X-Custom-One")
		x2 = r.Header.Get("X-Custom-Two")
		w.WriteHeader(200)
		_, _ = w.Write([]byte(`{}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_abc", WithBaseURL(srv.URL))
	err := c.request(context.Background(), http.MethodGet, "/v1/anything", nil, nil,
		WithHeader("X-Custom-One", "alpha"),
		WithHeader("X-Custom-Two", "beta"),
	)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	if x1 != "alpha" || x2 != "beta" {
		t.Fatalf("custom headers: x1=%q x2=%q", x1, x2)
	}
}

func TestRequest_DecodesAPIError_ToTypedSubclasses(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name        string
		status      int
		body        string
		headers     map[string]string
		assertError func(*testing.T, error)
	}{
		{
			name:   "400_validation",
			status: 400,
			body:   `{"code":"invalid_cursor","message":"invalid cursor","details":{"field":"cursor"}}`,
			assertError: func(t *testing.T, err error) {
				var ve *ValidationError
				if !errors.As(err, &ve) {
					t.Fatalf("expected *ValidationError, got %T: %v", err, err)
				}
				if ve.Code != "invalid_cursor" {
					t.Fatalf("code: %q", ve.Code)
				}
				if ve.Details["field"] != "cursor" {
					t.Fatalf("details: %v", ve.Details)
				}
			},
		},
		{
			name:   "401_auth",
			status: 401,
			body:   `{"code":"unauthorized","message":"unknown or revoked sk"}`,
			assertError: func(t *testing.T, err error) {
				var ae *AuthError
				if !errors.As(err, &ae) {
					t.Fatalf("expected *AuthError, got %T: %v", err, err)
				}
			},
		},
		{
			name:   "403_forbidden",
			status: 403,
			body:   `{"code":"forbidden","message":"key pair frozen"}`,
			assertError: func(t *testing.T, err error) {
				var fe *ForbiddenError
				if !errors.As(err, &fe) {
					t.Fatalf("expected *ForbiddenError, got %T: %v", err, err)
				}
			},
		},
		{
			name:   "404_not_found",
			status: 404,
			body:   `{"code":"not_found","message":"donation not found"}`,
			assertError: func(t *testing.T, err error) {
				var nf *NotFoundError
				if !errors.As(err, &nf) {
					t.Fatalf("expected *NotFoundError, got %T: %v", err, err)
				}
			},
		},
		{
			name:   "409_conflict",
			status: 409,
			body:   `{"code":"conflict","message":"already cancelled"}`,
			assertError: func(t *testing.T, err error) {
				var ce *ConflictError
				if !errors.As(err, &ce) {
					t.Fatalf("expected *ConflictError, got %T: %v", err, err)
				}
			},
		},
		{
			name:    "429_rate_limited_with_retry_after",
			status:  429,
			body:    `{"code":"rate_limited","message":"rate limit exceeded"}`,
			headers: map[string]string{"Retry-After": "13"},
			assertError: func(t *testing.T, err error) {
				var re *RateLimitError
				if !errors.As(err, &re) {
					t.Fatalf("expected *RateLimitError, got %T: %v", err, err)
				}
				if re.RetryAfter != 13*time.Second {
					t.Fatalf("retry-after: %v", re.RetryAfter)
				}
			},
		},
		{
			name:   "422_unprocessable_is_validation_error",
			status: 422,
			body:   `{"code":"validation_error","message":"amount required","details":{"loc":["body","amount_cents"]}}`,
			assertError: func(t *testing.T, err error) {
				var ve *ValidationError
				if !errors.As(err, &ve) {
					t.Fatalf("expected *ValidationError, got %T: %v", err, err)
				}
				if ve.Details["loc"] == nil {
					t.Fatalf("loc missing in details: %v", ve.Details)
				}
			},
		},
		{
			name:   "500_generic_api_error",
			status: 500,
			body:   `{"code":"server_error","message":"boom"}`,
			assertError: func(t *testing.T, err error) {
				var api *APIError
				if !errors.As(err, &api) {
					t.Fatalf("expected *APIError, got %T: %v", err, err)
				}
				if api.StatusCode != 500 {
					t.Fatalf("status: %d", api.StatusCode)
				}
			},
		},
		{
			name:   "502_bad_gateway",
			status: 502,
			body:   `{"code":"processor_error","message":"upstream"}`,
			assertError: func(t *testing.T, err error) {
				var bg *BadGatewayError
				if !errors.As(err, &bg) {
					t.Fatalf("expected *BadGatewayError, got %T: %v", err, err)
				}
			},
		},
		{
			name:   "503_unavailable",
			status: 503,
			body:   `{"code":"not_configured","message":"platform pricing not configured"}`,
			assertError: func(t *testing.T, err error) {
				var sa *ServiceUnavailableError
				if !errors.As(err, &sa) {
					t.Fatalf("expected *ServiceUnavailableError, got %T: %v", err, err)
				}
			},
		},
	}

	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				for k, v := range tc.headers {
					w.Header().Set(k, v)
				}
				w.Header().Set("X-Request-Id", "req_test_xyz")
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			t.Cleanup(srv.Close)

			c, _ := New("sk_test_abc", WithBaseURL(srv.URL), WithRetries(0))
			err := c.request(context.Background(), http.MethodGet, "/v1/anything", nil, nil)
			if err == nil {
				t.Fatalf("expected error")
			}
			tc.assertError(t, err)
			// All typed subclasses unwrap to *APIError, which carries
			// the request ID on a successful header parse.
			var api *APIError
			if errors.As(err, &api) && api.RequestID != "req_test_xyz" {
				t.Fatalf("request_id lost: %q", api.RequestID)
			}
		})
	}
}

func TestRequest_DecodesSuccessBody(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(200)
		_, _ = w.Write([]byte(`{"hello":"world"}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_abc", WithBaseURL(srv.URL))
	var got map[string]string
	if err := c.request(context.Background(), http.MethodGet, "/v1/anything", nil, &got); err != nil {
		t.Fatalf("request: %v", err)
	}
	if got["hello"] != "world" {
		t.Fatalf("decoded body: %v", got)
	}
}

func TestRequest_NoBody_PostMarshalsCorrectly(t *testing.T) {
	t.Parallel()
	var seen string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		seen = string(body)
		w.WriteHeader(200)
		_, _ = w.Write([]byte(`{}`))
	}))
	t.Cleanup(srv.Close)

	c, _ := New("sk_test_abc", WithBaseURL(srv.URL))
	body := map[string]any{"x": 1, "y": "z"}
	if err := c.request(context.Background(), http.MethodPost, "/v1/anything", body, nil); err != nil {
		t.Fatalf("request: %v", err)
	}
	var probe map[string]any
	if err := json.Unmarshal([]byte(seen), &probe); err != nil {
		t.Fatalf("body marshal: %v", err)
	}
	if probe["x"].(float64) != 1 || probe["y"].(string) != "z" {
		t.Fatalf("body: %v", probe)
	}
}

func TestRequest_LoggerLines(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(204)
	}))
	t.Cleanup(srv.Close)

	logBuf := &bytes.Buffer{}
	c, _ := New("sk_test_abc", WithBaseURL(srv.URL), WithLogger(logBuf))
	if err := c.request(context.Background(), http.MethodGet, "/v1/x", nil, nil); err != nil {
		t.Fatalf("request: %v", err)
	}
	if !strings.Contains(logBuf.String(), "GET /v1/x -> 204") {
		t.Fatalf("logger missing line: %q", logBuf.String())
	}
}

func TestAddQueryParams(t *testing.T) {
	t.Parallel()
	if got := addQueryParams("/x", nil); got != "/x" {
		t.Fatalf("nil params: %q", got)
	}
	if got := addQueryParams("/x", map[string]string{}); got != "/x" {
		t.Fatalf("empty params: %q", got)
	}
	if got := addQueryParams("/x", map[string]string{"a": "1", "b": ""}); !strings.Contains(got, "a=1") || strings.Contains(got, "b=") {
		t.Fatalf("empty values not skipped: %q", got)
	}
}
