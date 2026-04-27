package donationsembed

import (
	"crypto/rand"
	"encoding/hex"
	"strings"
)

// IdempotencyKey returns a UUIDv4-shaped, use-case-prefixed identifier
// suitable for the Idempotency-Key header.
//
// Format: "<usage>-xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx" where the
// suffix is a UUIDv4 (RFC 4122 §4.4) with the variant + version bits
// set, and y is one of [8, 9, a, b]. Pass an empty usage to omit the
// prefix.
//
// The implementation uses crypto/rand only — no third-party UUID
// dependency — so the SDK keeps a zero-dep posture (other than stdlib).
//
// Example:
//
//	key := donationsembed.IdempotencyKey("refund")
//	resp, err := c.RefundDonation(ctx, donID, params, donationsembed.WithIdempotencyKey(key))
func IdempotencyKey(usage string) string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		// crypto/rand failure on supported platforms is non-recoverable;
		// returning a key that can't be deduped is worse than panicking
		// because the customer's retries would each be a fresh side
		// effect. Hard-fail loudly rather than silently break dedupe.
		panic("donationsembed: crypto/rand failed: " + err.Error())
	}
	// RFC 4122 variant (10xxxxxx) + version (0100xxxx for v4).
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80

	hexStr := hex.EncodeToString(b[:])
	uuid := strings.Join([]string{
		hexStr[0:8],
		hexStr[8:12],
		hexStr[12:16],
		hexStr[16:20],
		hexStr[20:32],
	}, "-")

	if usage == "" {
		return uuid
	}
	return usage + "-" + uuid
}
