package orchestration

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"openalbert/apps/backend/internal/domain"
	"openalbert/apps/backend/internal/integrations"
	"openalbert/apps/backend/internal/storage"
	"openalbert/apps/backend/internal/telemetry"
)

type lockedLog struct {
	sync.Mutex
	bytes.Buffer
}

func (b *lockedLog) Write(p []byte) (int, error) {
	b.Lock()
	defer b.Unlock()
	return b.Buffer.Write(p)
}
func (b *lockedLog) snapshot() string { b.Lock(); defer b.Unlock(); return b.Buffer.String() }

func TestWorkflowSummaryCountsWorkAndPropagatesTurnToDelivery(t *testing.T) {
	a, repo, _, conv := newFixture(t)
	var logs lockedLog
	a.Logger = telemetry.New(&logs)
	a.Model = &scriptedModel{run: func(n int, _ []domain.Message) (domain.Message, error) {
		if n == 0 {
			return calls(call("read", "web_read", map[string]string{"url": "https://example.com"}), call("bad", "web_read", map[string]any{"url": []int{1}})), nil
		}
		return reply("Done"), nil
	}}
	clk := NewFakeClock(time.Now().UTC())
	r := newTestRuntime(a, clk, time.Minute, 4)
	if err := r.SignalSession(context.Background(), conv.ID, Event{ID: "first"}); err != nil {
		t.Fatal(err)
	}
	waitWithFakeClock(t, r, clk)
	var summary map[string]any
	for _, line := range strings.Split(strings.TrimSpace(logs.snapshot()), "\n") {
		var row map[string]any
		if err := json.Unmarshal([]byte(line), &row); err != nil {
			t.Fatal(err)
		}
		if row["operation"] == "turn.complete" {
			summary = row
		}
	}
	if summary == nil || summary["model_calls"] != float64(3) || summary["tool_calls"] != float64(3) || summary["tool_errors"] != float64(1) || summary["input_tokens"] != float64(30) || summary["output_tokens"] != float64(15) {
		t.Fatalf("wrong aggregate: %v", summary)
	}
	if summary["attempt"] != float64(1) || summary["workflow_id"] == nil || summary["trigger"] != "message" {
		t.Fatalf("missing activity context: %v", summary)
	}
	rows, err := repo.PendingOutgoing(context.Background(), 10)
	if err != nil || len(rows) != 1 || rows[0].TurnID != summary["turn_id"] || rows[0].StartedAt.IsZero() {
		t.Fatalf("delivery correlation missing: %+v %v", rows, err)
	}
}

func TestDeliveryLogIncludesTurnAndActualLatency(t *testing.T) {
	r, repo, conv := deliveryRuntime(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"ok":true,"result":{"message_id":1}}`))
	})
	var logs bytes.Buffer
	r.Logger = telemetry.New(&logs)
	start := time.Now().Add(-5 * time.Second)
	if err := repo.EnqueueOutgoing(context.Background(), domain.Outgoing{ID: "trace", Conversation: conv, Text: "Private content", TurnID: "turn-1", SessionID: "session", Trigger: "message", StartedAt: start, ReceivedAt: start.Add(-time.Second), EnqueuedAt: time.Now().Add(-time.Second), PartCount: 1}); err != nil {
		t.Fatal(err)
	}
	if err := r.DeliverOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	var row map[string]any
	if err := json.Unmarshal(logs.Bytes(), &row); err != nil {
		t.Fatal(err)
	}
	if row["turn_id"] != "turn-1" || row["delivery_state"] != "sent" || row["since_received_ms"].(float64) < 6000 || row["queue_wait_ms"].(float64) < 1000 || row["first_part"] != true || row["attempt"] != float64(1) {
		t.Fatalf("wrong delivery event: %v", row)
	}
	if strings.Contains(logs.String(), "Private content") {
		t.Fatal("message body leaked")
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestTelegramPollErrorLogsActualDurationAndSafeTransportReason(t *testing.T) {
	const secretToken = "123456:POLL_SECRET_TOKEN"
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		time.Sleep(60 * time.Millisecond)
		return nil, &url.Error{Op: "Post", URL: req.URL.String(), Err: context.DeadlineExceeded}
	})}
	tg, err := integrations.NewTelegram(integrations.TelegramConfig{
		Token:          secretToken,
		BaseURL:        "https://api.telegram.org",
		AllowedUserIDs: []int64{7},
		HTTPClient:     client,
	})
	if err != nil {
		t.Fatal(err)
	}

	var logs lockedLog
	clk := NewFakeClock(time.Now().UTC())
	r := &Runtime{
		Repo:     storage.NewMemory(),
		Telegram: tg,
		Logger:   telemetry.New(&logs),
		Clock:    clk,
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		r.poll(ctx)
	}()

	// Wait until the failed poll event is logged, then cancel during the 5s retry pause.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if strings.Contains(logs.snapshot(), `"telegram.poll"`) {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	cancel()
	<-done

	raw := strings.TrimSpace(logs.snapshot())
	if raw == "" {
		t.Fatal("expected telegram.poll error log")
	}
	if strings.Contains(raw, secretToken) || strings.Contains(raw, "api.telegram.org") {
		t.Fatalf("telegram.poll log leaked token or URL: %s", raw)
	}
	var row map[string]any
	if err := json.Unmarshal([]byte(strings.Split(raw, "\n")[0]), &row); err != nil {
		t.Fatalf("unmarshal log: %v (%s)", err, raw)
	}
	if row["operation"] != "telegram.poll" || row["result"] != "error" {
		t.Fatalf("unexpected poll log row: %v", row)
	}
	if row["error_code"] != "timeout" || row["transport_error"] != "timeout" || row["retryable"] != true {
		t.Fatalf("unexpected poll error classification: %v", row)
	}
	durationMS, ok := row["duration_ms"].(float64)
	if !ok || durationMS < 50 {
		t.Fatalf("expected actual poll duration >= 50ms, got %v (%v)", row["duration_ms"], row)
	}
}
