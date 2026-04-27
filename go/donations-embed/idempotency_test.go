package donationsembed

import (
	"regexp"
	"strings"
	"testing"
)

func TestIdempotencyKey_FormatWithoutPrefix(t *testing.T) {
	t.Parallel()
	uuidV4Re := regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	got := IdempotencyKey("")
	if !uuidV4Re.MatchString(got) {
		t.Fatalf("not a UUIDv4: %q", got)
	}
}

func TestIdempotencyKey_PrefixApplied(t *testing.T) {
	t.Parallel()
	got := IdempotencyKey("refund")
	if !strings.HasPrefix(got, "refund-") {
		t.Fatalf("missing prefix: %q", got)
	}
	uuidPart := strings.TrimPrefix(got, "refund-")
	uuidV4Re := regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	if !uuidV4Re.MatchString(uuidPart) {
		t.Fatalf("uuid part malformed: %q", uuidPart)
	}
}

func TestIdempotencyKey_UniquenessAcross1k(t *testing.T) {
	t.Parallel()
	seen := make(map[string]bool, 1000)
	for i := 0; i < 1000; i++ {
		k := IdempotencyKey("x")
		if seen[k] {
			t.Fatalf("collision at i=%d: %q", i, k)
		}
		seen[k] = true
	}
}
