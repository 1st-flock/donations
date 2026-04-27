// stream_recurring walks the entire active recurring schedule list,
// page by page, printing one line per schedule. Demonstrates cursor
// pagination + status filtering.
//
// Run:
//
//	export FLOCK_API_KEY=sk_test_…
//	go run ./examples/stream_recurring
//	# or filter to a specific status:
//	go run ./examples/stream_recurring -status paused
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"time"

	donationsembed "gitlab.com/1st-flock/donations/go/donations-embed"
)

func main() {
	statusFlag := flag.String("status", "active", "filter by status: active|paused|cancelled")
	limitFlag := flag.Int("limit", 100, "page size (server caps at 200)")
	flag.Parse()

	apiKey := os.Getenv("FLOCK_API_KEY")
	if apiKey == "" {
		log.Fatal("FLOCK_API_KEY is required")
	}

	c, err := donationsembed.New(apiKey)
	if err != nil {
		log.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	cursor := ""
	pages := 0
	totalSchedules := 0
	for {
		page, err := c.ListRecurring(ctx, &donationsembed.ListRecurringParams{
			Cursor: cursor,
			Limit:  *limitFlag,
			Status: donationsembed.RecurringStatus(*statusFlag),
		})
		if err != nil {
			log.Fatalf("list recurring: %v", err)
		}
		pages++

		for _, r := range page.Recurring {
			totalSchedules++
			next := ""
			if r.NextChargeDate != nil {
				next = *r.NextChargeDate
			}
			fmt.Printf("%s  %s  %d cents  %s/%d  status=%s  next=%s\n",
				r.ID, r.DonorEmail, r.AmountCents, r.Interval, r.IntervalCount, r.Status, next)
		}

		if page.NextCursor == nil || *page.NextCursor == "" {
			break
		}
		cursor = *page.NextCursor
	}

	fmt.Fprintf(os.Stderr, "\n%d schedule(s) across %d page(s)\n", totalSchedules, pages)
}
