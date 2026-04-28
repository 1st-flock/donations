// Package main is the Go SDK validation driver.
//
// Reads the orchestrator-emitted descriptor at $SANDBOX_JSON (default
// /tmp/sandbox.json), connects to the running main-api with the seeded
// sandbox sk, and exercises the four customer-facing surfaces the
// gitlab.com/1st-flock/donations/go/donations-embed package vends:
//
//  1. ListDonations    must return the donation seeded by the
//     test_real_donor_flow.py card flow.
//  2. GetDonation      must round-trip the same row.
//  3. RefundDonation   partial refund (1¢) against the real donation,
//     which the embed forwards to the 1st Flock sandbox
//     gateway; the response carries a real
//     ProcessorRefundID.
//  4. TestWebhook      fires a synthetic donation.completed event;
//     the orchestrator's webhook sink captures the
//     delivery + the driver verifies the
//     Flock-Signature HMAC.
//
// On success: prints PASS + key identifiers to stdout, exits 0.
// On failure: prints FAIL + the error, exits 1.
//
// Run from the donations-embed package root:
//
//	SANDBOX_JSON=/tmp/sandbox.json go run ./sandbox
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	donationsembed "gitlab.com/1st-flock/donations/go/donations-embed"
)

type sandboxCfg struct {
	BaseURL         string `json:"base_url"`
	PublishableKey  string `json:"publishable_key"`
	SecretKey       string `json:"secret_key"`
	SigningSecret   string `json:"signing_secret"`
	WebhookSinkPath string `json:"webhook_sink_path"`
	OrganizationID  string `json:"organization_id"`
	FundID          string `json:"fund_id"`
}

type sinkRecord struct {
	Signature      string `json:"signature"`
	SignatureLower string `json:"signature_lower"`
	Body           string `json:"body"`
	TimestampRecv  string `json:"timestamp_received"`
}

func loadCfg() (*sandboxCfg, error) {
	path := os.Getenv("SANDBOX_JSON")
	if path == "" {
		path = "/tmp/sandbox.json"
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", path, err)
	}
	var cfg sandboxCfg
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return nil, fmt.Errorf("parse %s: %w", path, err)
	}
	return &cfg, nil
}

// waitForEnvelope polls the JSONL sink for an envelope with the given
// event id, returning the captured record when it lands.
func waitForEnvelope(sinkPath, eventID string, timeout time.Duration) (*sinkRecord, error) {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		raw, err := os.ReadFile(sinkPath)
		if err == nil && len(raw) > 0 {
			for _, line := range strings.Split(string(raw), "\n") {
				if strings.TrimSpace(line) == "" {
					continue
				}
				var rec sinkRecord
				if err := json.Unmarshal([]byte(line), &rec); err != nil {
					continue
				}
				var body struct {
					ID string `json:"id"`
				}
				if err := json.Unmarshal([]byte(rec.Body), &body); err != nil {
					continue
				}
				if body.ID == eventID {
					return &rec, nil
				}
			}
		}
		time.Sleep(250 * time.Millisecond)
	}
	return nil, fmt.Errorf("synthetic webhook %s never landed at %s within %s", eventID, sinkPath, timeout)
}

func run() error {
	cfg, err := loadCfg()
	if err != nil {
		return err
	}
	fmt.Printf("[GO] base_url=%s\n", cfg.BaseURL)
	fmt.Printf("[GO] sk_prefix=%s…\n", cfg.SecretKey[:12])

	cli, err := donationsembed.New(cfg.SecretKey, donationsembed.WithBaseURL(cfg.BaseURL))
	if err != nil {
		return fmt.Errorf("client construct: %w", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	// 1. ListDonations.
	limit := 10
	page, err := cli.ListDonations(ctx, &donationsembed.ListDonationsParams{Limit: limit})
	if err != nil {
		return fmt.Errorf("ListDonations: %w", err)
	}
	fmt.Printf("[GO] ListDonations → %d items\n", len(page.Donations))
	if len(page.Donations) == 0 {
		return fmt.Errorf(
			"expected at least 1 donation seeded by test_real_donor_flow.py; " +
				"run the cross-SDK seed pytest BEFORE this driver",
		)
	}
	target := page.Donations[0]
	fmt.Printf("[GO] target donation id=%s gross=%d status=%s\n",
		target.ID, target.GrossAmountCents, target.Status)

	// 2. GetDonation.
	detail, err := cli.GetDonation(ctx, target.ID)
	if err != nil {
		return fmt.Errorf("GetDonation: %w", err)
	}
	if detail.ID != target.ID {
		return fmt.Errorf("GetDonation id mismatch: %s vs %s", detail.ID, target.ID)
	}
	fmt.Printf("[GO] GetDonation → confirmation_id=%s gross=%d cents\n",
		detail.ConfirmationID, detail.GrossAmountCents)

	// 3. RefundDonation — issue a real 1¢ partial refund.
	cents := int64(1)
	reason := "go-sdk-validate"
	refund, err := cli.RefundDonation(ctx, target.ID, &donationsembed.RefundParams{
		AmountCents: &cents,
		Reason:      &reason,
	})
	if err != nil {
		return fmt.Errorf("RefundDonation: %w", err)
	}
	fmt.Printf("[GO] RefundDonation → processor_refund_id=%s refund_amount=%d cents\n",
		refund.ProcessorRefundID, refund.RefundAmountCents)

	// 4. TestWebhook — fire a synthetic event.
	test, err := cli.TestWebhook(ctx, donationsembed.EventDonationCompleted)
	if err != nil {
		return fmt.Errorf("TestWebhook: %w", err)
	}
	fmt.Printf("[GO] TestWebhook → event_id=%s queued=%t\n", test.EventID, test.Queued)

	// Wait for the synthetic envelope to land on the sink.
	captured, err := waitForEnvelope(cfg.WebhookSinkPath, test.EventID, 15*time.Second)
	if err != nil {
		return err
	}
	sig := captured.Signature
	if sig == "" {
		sig = captured.SignatureLower
	}

	// 5. VerifyWebhook — recompute the HMAC.
	event, err := donationsembed.VerifyWebhook(
		[]byte(captured.Body), sig, []byte(cfg.SigningSecret),
	)
	if err != nil {
		return fmt.Errorf("VerifyWebhook: %w", err)
	}
	sigV1Prefix := ""
	for _, p := range strings.Split(sig, ",") {
		if strings.HasPrefix(p, "v1=") && len(p) >= 19 {
			sigV1Prefix = p[3:19]
			break
		}
	}
	fmt.Printf("[GO] VerifyWebhook → event.id=%s type=%s sig_v1_prefix=%s…\n",
		event.ID, event.Type, sigV1Prefix)

	fmt.Println("[GO] PASS")
	return nil
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintf(os.Stderr, "[GO] FAIL: %v\n", err)
		os.Exit(1)
	}
}
