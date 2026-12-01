package inspector

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type fakeToolUsageStore struct {
	records []ToolUsageRecord
	err     error
}

func (f fakeToolUsageStore) InspectToolUsage(_ context.Context, from, to time.Time) ([]ToolUsageRecord, error) {
	if f.err != nil {
		return nil, f.err
	}
	out := []ToolUsageRecord{}
	for _, r := range f.records {
		if from.IsZero() && to.IsZero() {
			out = append(out, r)
			continue
		}
		if !r.StartedAt.Before(from) && r.StartedAt.Before(to) {
			out = append(out, r)
		}
	}
	return out, nil
}

func timePtr(t time.Time) *time.Time { return &t }

func TestInspectorToolStatsEndpointAndPeriods(t *testing.T) {
	now := time.Date(2026, 12, 1, 15, 30, 0, 0, time.UTC)
	store := fakeToolUsageStore{
		records: []ToolUsageRecord{
			{
				TraceID: "tr-now", SessionID: "s1",
				StartedAt: now, EndedAt: timePtr(now.Add(400 * time.Millisecond)),
				Name: "web_search", Status: "completed", Trigger: "message",
			},
			{
				TraceID: "tr-2h-fail", SessionID: "s1",
				StartedAt: now.Add(-2 * time.Hour), EndedAt: timePtr(now.Add(-2*time.Hour + 1200*time.Millisecond)),
				Name: "web_search", Status: "failed", Trigger: "message",
			},
			{
				TraceID: "tr-3d-ok", SessionID: "s2",
				StartedAt: now.AddDate(0, 0, -3), EndedAt: timePtr(now.AddDate(0, 0, -3).Add(200 * time.Millisecond)),
				Name: "memory_search", Status: "completed", Trigger: "task",
			},
			{
				TraceID: "tr-15d-ok", SessionID: "s3",
				StartedAt: now.AddDate(0, 0, -15), EndedAt: timePtr(now.AddDate(0, 0, -15).Add(500 * time.Millisecond)),
				Name: "web_read", Status: "completed", Trigger: "initiative",
			},
			{
				TraceID: "tr-60d-cancel", SessionID: "s4",
				StartedAt: now.AddDate(0, 0, -60),
				Name:      "computer_exec", Status: "cancelled", Trigger: "coding",
			},
		},
	}

	mux := http.NewServeMux()
	registerToolsWithNow(mux, store, func() time.Time { return now })

	// Default period (7d)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "http://localhost/api/inspect/tools/stats", nil))
	if rec.Code != 200 || !strings.Contains(rec.Header().Get("Cache-Control"), "no-store") {
		t.Fatalf("unexpected default response: %d %s", rec.Code, rec.Body.String())
	}
	var r7 ToolStatsReport
	if err := json.Unmarshal(rec.Body.Bytes(), &r7); err != nil {
		t.Fatal(err)
	}
	if r7.Period != "7d" || r7.BucketUnit != "day" || len(r7.Timeline) != 7 {
		t.Fatalf("unexpected 7d header: period=%q unit=%q timeline=%d", r7.Period, r7.BucketUnit, len(r7.Timeline))
	}
	if r7.Totals.TotalCalls != 3 || r7.Totals.UniqueTools != 2 || r7.Totals.SucceededCalls != 2 || r7.Totals.FailedCalls != 1 {
		t.Fatalf("unexpected 7d totals: %+v", r7.Totals)
	}
	if r7.Totals.SuccessRatePercent == nil || *r7.Totals.SuccessRatePercent != 66.7 {
		t.Fatalf("unexpected 7d success rate: %+v", r7.Totals.SuccessRatePercent)
	}
	if r7.Totals.AvgDurationMs == nil || *r7.Totals.AvgDurationMs != 600 {
		t.Fatalf("unexpected 7d avg duration: %+v", r7.Totals.AvgDurationMs)
	}
	if len(r7.ByTool) != 2 || r7.ByTool[0].Name != "web_search" || r7.ByTool[0].TotalCalls != 2 || r7.ByTool[1].Name != "memory_search" {
		t.Fatalf("unexpected 7d by_tool: %+v", r7.ByTool)
	}
	if len(r7.RecentFailures) != 1 || r7.RecentFailures[0].TraceID != "tr-2h-fail" {
		t.Fatalf("unexpected 7d recent failures: %+v", r7.RecentFailures)
	}

	// 24h period (includes exact `now` boundary and hourly buckets)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "http://localhost/api/inspect/tools/stats?period=24h", nil))
	if rec.Code != 200 {
		t.Fatalf("24h failed: %d", rec.Code)
	}
	var r24 ToolStatsReport
	if err := json.Unmarshal(rec.Body.Bytes(), &r24); err != nil {
		t.Fatal(err)
	}
	if r24.Period != "24h" || r24.BucketUnit != "hour" || r24.Totals.TotalCalls != 2 || len(r24.Timeline) != 25 {
		t.Fatalf("unexpected 24h report: period=%q unit=%q total=%d buckets=%d", r24.Period, r24.BucketUnit, r24.Totals.TotalCalls, len(r24.Timeline))
	}

	// 30d period
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "http://localhost/api/inspect/tools/stats?period=30d", nil))
	if rec.Code != 200 {
		t.Fatalf("30d failed: %d", rec.Code)
	}
	var r30 ToolStatsReport
	if err := json.Unmarshal(rec.Body.Bytes(), &r30); err != nil {
		t.Fatal(err)
	}
	if r30.Period != "30d" || r30.Totals.TotalCalls != 4 || len(r30.Timeline) != 30 {
		t.Fatalf("unexpected 30d report: total=%d buckets=%d", r30.Totals.TotalCalls, len(r30.Timeline))
	}

	// all period
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "http://localhost/api/inspect/tools/stats?period=all", nil))
	if rec.Code != 200 {
		t.Fatalf("all failed: %d", rec.Code)
	}
	var rAll ToolStatsReport
	if err := json.Unmarshal(rec.Body.Bytes(), &rAll); err != nil {
		t.Fatal(err)
	}
	if rAll.Period != "all" || rAll.Totals.TotalCalls != 5 || rAll.Totals.CancelledCalls != 1 || rAll.Totals.UniqueTools != 4 {
		t.Fatalf("unexpected all report: %+v", rAll.Totals)
	}

	// Invalid period and non-GET method
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "http://localhost/api/inspect/tools/stats?period=99d", nil))
	if rec.Code != 400 {
		t.Fatalf("expected 400 for invalid period, got %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("POST", "http://localhost/api/inspect/tools/stats", nil))
	if rec.Code != 405 {
		t.Fatalf("expected 405 for POST, got %d", rec.Code)
	}

	// Store error returns 500
	errMux := http.NewServeMux()
	registerToolsWithNow(errMux, fakeToolUsageStore{err: errors.New("boom")}, func() time.Time { return now })
	rec = httptest.NewRecorder()
	errMux.ServeHTTP(rec, httptest.NewRequest("GET", "http://localhost/api/inspect/tools/stats", nil))
	if rec.Code != 500 {
		t.Fatalf("expected 500 on store error, got %d", rec.Code)
	}
}

func TestComputeToolStatsEdgeCasesAndEmptyStates(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)

	// Empty all-time dataset
	emptyAll := computeToolStatsReport("all", nil, nil, nil, now)
	if emptyAll.Totals.TotalCalls != 0 || emptyAll.Totals.UniqueTools != 0 || emptyAll.Totals.SuccessRatePercent != nil || emptyAll.Totals.AvgDurationMs != nil {
		t.Fatalf("unexpected empty totals: %+v", emptyAll.Totals)
	}
	if len(emptyAll.ByTool) != 0 || len(emptyAll.Timeline) != 0 || len(emptyAll.RecentFailures) != 0 {
		t.Fatalf("expected empty slices: %+v", emptyAll)
	}
	if len(emptyAll.ByTrigger) != 4 {
		t.Fatalf("expected 4 canonical trigger rows with zero counts, got %+v", emptyAll.ByTrigger)
	}

	// Unfinished/cancelled/unknown calls and negative/missing durations
	t0 := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	records := []ToolUsageRecord{
		{TraceID: "r1", SessionID: "s1", StartedAt: t0, Name: "alpha", Status: "running", Trigger: "message"},
		{TraceID: "r2", SessionID: "s1", StartedAt: t0.Add(time.Minute), EndedAt: timePtr(t0), Name: "alpha", Status: "cancelled", Trigger: "other_src"},
		{TraceID: "r3", SessionID: "s1", StartedAt: t0.Add(2 * time.Minute), Name: "", Status: "", Trigger: ""},
		{TraceID: "r4", SessionID: "s1", StartedAt: t0.Add(3 * time.Minute), EndedAt: timePtr(t0.Add(3*time.Minute + 250*time.Millisecond)), Name: "beta", Status: "completed", Trigger: "message"},
		{TraceID: "r5", SessionID: "s1", StartedAt: t0.Add(4 * time.Minute), EndedAt: timePtr(t0.Add(4*time.Minute + 750*time.Millisecond)), Name: "beta", Status: "failed", Trigger: "message"},
		{TraceID: "r6", SessionID: "s1", StartedAt: t0.Add(5 * time.Minute), EndedAt: timePtr(t0.Add(5*time.Minute + 100*time.Millisecond)), Name: "gamma", Status: "failed", Trigger: "task"},
		{TraceID: "r7", SessionID: "s1", StartedAt: t0.Add(6 * time.Minute), EndedAt: timePtr(t0.Add(6*time.Minute + 100*time.Millisecond)), Name: "gamma", Status: "failed", Trigger: "task"},
	}
	rep := computeToolStatsReport("all", records, nil, nil, now)
	if rep.Totals.TotalCalls != 7 || rep.Totals.SucceededCalls != 1 || rep.Totals.FailedCalls != 3 || rep.Totals.CancelledCalls != 1 || rep.Totals.RunningCalls != 1 || rep.Totals.UnknownCalls != 1 {
		t.Fatalf("unexpected mixed status totals: %+v", rep.Totals)
	}
	// Success rate is computed over resolved completed+failed (1 / 4 = 25.0%)
	if rep.Totals.SuccessRatePercent == nil || *rep.Totals.SuccessRatePercent != 25.0 {
		t.Fatalf("unexpected success rate: %+v", rep.Totals.SuccessRatePercent)
	}
	// Avg duration ignores missing and negative durations: (250+750+100+100)/4 = 300ms
	if rep.Totals.AvgDurationMs == nil || *rep.Totals.AvgDurationMs != 300 {
		t.Fatalf("unexpected avg duration: %+v", rep.Totals.AvgDurationMs)
	}
	// Deterministic sorting: TotalCalls DESC, FailedCalls DESC, Name ASC -> gamma(2,2f), beta(2,1f), alpha(2,0f), unknown(1,0f)
	gotOrder := []string{rep.ByTool[0].Name, rep.ByTool[1].Name, rep.ByTool[2].Name, rep.ByTool[3].Name}
	wantOrder := []string{"gamma", "beta", "alpha", "unknown"}
	for i := range wantOrder {
		if gotOrder[i] != wantOrder[i] {
			t.Fatalf("unexpected tool ordering: got %v want %v", gotOrder, wantOrder)
		}
	}
	// alpha has only running+cancelled so its success rate and avg duration must be nil
	alpha := rep.ByTool[2]
	if alpha.SuccessRatePercent != nil || alpha.AvgDurationMs != nil {
		t.Fatalf("alpha should have nil success_rate and avg_duration: %+v", alpha)
	}
	// unknown trigger appears because unknown calls > 0
	if len(rep.ByTrigger) != 5 || rep.ByTrigger[4].Trigger != "unknown" || rep.ByTrigger[4].TotalCalls != 2 {
		t.Fatalf("expected unknown trigger breakdown with 2 calls, got %+v", rep.ByTrigger)
	}
}

func TestComputeToolStatsTimelineClampAndFailureLimit(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	records := make([]ToolUsageRecord, 0, 15)
	// Oldest record 120 days ago -> should clamp timeline to 90 days
	records = append(records, ToolUsageRecord{
		TraceID: "old", SessionID: "s0", StartedAt: now.AddDate(0, 0, -120),
		Name: "web_read", Status: "completed", Trigger: "message",
	})
	// 12 failures out of chronological order -> recent_failures must keep newest 10 descending
	for i := 0; i < 12; i++ {
		records = append(records, ToolUsageRecord{
			TraceID:   fmt.Sprintf("fail-%02d", i),
			SessionID: "s1",
			StartedAt: now.Add(-time.Duration(12-i) * time.Minute),
			Name:      "computer_exec",
			Status:    "failed",
			Trigger:   "task",
		})
	}
	rep := computeToolStatsReport("all", records, nil, nil, now)
	if rep.TimelineWindowDays != maxDailyWindowDays || len(rep.Timeline) != maxDailyWindowDays {
		t.Fatalf("expected timeline clamped to %d days, got window=%d len=%d", maxDailyWindowDays, rep.TimelineWindowDays, len(rep.Timeline))
	}
	if len(rep.RecentFailures) != maxRecentToolFailures {
		t.Fatalf("expected %d recent failures, got %d", maxRecentToolFailures, len(rep.RecentFailures))
	}
	if rep.RecentFailures[0].TraceID != "fail-11" || rep.RecentFailures[9].TraceID != "fail-02" {
		t.Fatalf("unexpected recent failure ordering: first=%s last=%s", rep.RecentFailures[0].TraceID, rep.RecentFailures[9].TraceID)
	}
}
