package inspector

import (
	"context"
	"math"
	"net/http"
	"sort"
	"strings"
	"time"
)

const (
	defaultToolsPeriod    = "7d"
	maxRecentToolFailures = 10
)

var validToolPeriods = []string{"24h", "7d", "30d", "all"}

type ToolUsageRecord struct {
	TraceID   string
	SessionID string
	StartedAt time.Time
	EndedAt   *time.Time
	Name      string
	Status    string
	Trigger   string
}

type ToolUsageStore interface {
	InspectToolUsage(ctx context.Context, from, to time.Time) ([]ToolUsageRecord, error)
}

type ToolTotals struct {
	TotalCalls         int      `json:"total_calls"`
	UniqueTools        int      `json:"unique_tools"`
	SucceededCalls     int      `json:"succeeded_calls"`
	FailedCalls        int      `json:"failed_calls"`
	CancelledCalls     int      `json:"cancelled_calls"`
	RunningCalls       int      `json:"running_calls"`
	UnknownCalls       int      `json:"unknown_calls,omitempty"`
	SuccessRatePercent *float64 `json:"success_rate_percent,omitempty"`
	AvgDurationMs      *int64   `json:"avg_duration_ms,omitempty"`
}

type ToolBreakdown struct {
	Name               string     `json:"name"`
	TotalCalls         int        `json:"total_calls"`
	SucceededCalls     int        `json:"succeeded_calls"`
	FailedCalls        int        `json:"failed_calls"`
	CancelledCalls     int        `json:"cancelled_calls"`
	RunningCalls       int        `json:"running_calls"`
	UnknownCalls       int        `json:"unknown_calls,omitempty"`
	SharePercent       float64    `json:"share_percent"`
	SuccessRatePercent *float64   `json:"success_rate_percent,omitempty"`
	AvgDurationMs      *int64     `json:"avg_duration_ms,omitempty"`
	LastCalledAt       *time.Time `json:"last_called_at,omitempty"`
}

type ToolTriggerBreakdown struct {
	Trigger        string  `json:"trigger"`
	TotalCalls     int     `json:"total_calls"`
	SucceededCalls int     `json:"succeeded_calls"`
	FailedCalls    int     `json:"failed_calls"`
	SharePercent   float64 `json:"share_percent"`
}

type ToolTimelinePoint struct {
	Bucket    string `json:"bucket"`
	Total     int    `json:"total"`
	Succeeded int    `json:"succeeded"`
	Failed    int    `json:"failed"`
	Other     int    `json:"other"`
}

type ToolFailureEvent struct {
	TraceID    string     `json:"trace_id"`
	SessionID  string     `json:"session_id,omitempty"`
	StartedAt  time.Time  `json:"started_at"`
	EndedAt    *time.Time `json:"ended_at,omitempty"`
	DurationMs *int64     `json:"duration_ms,omitempty"`
	Name       string     `json:"name"`
	Status     string     `json:"status"`
	Trigger    string     `json:"trigger,omitempty"`
}

type ToolStatsReport struct {
	Period             string                 `json:"period"`
	PeriodStart        *time.Time             `json:"period_start,omitempty"`
	PeriodEnd          *time.Time             `json:"period_end,omitempty"`
	AvailablePeriods   []string               `json:"available_periods"`
	Totals             ToolTotals             `json:"totals"`
	ByTool             []ToolBreakdown        `json:"by_tool"`
	ByTrigger          []ToolTriggerBreakdown `json:"by_trigger"`
	Timeline           []ToolTimelinePoint    `json:"timeline"`
	BucketUnit         string                 `json:"bucket_unit"`
	TimelineWindowDays int                    `json:"timeline_window_days,omitempty"`
	RecentFailures     []ToolFailureEvent     `json:"recent_failures"`
}

// RegisterTools exposes read-only tool invocation statistics aggregated from
// persisted tool traces over a selectable time window.
func RegisterTools(mux *http.ServeMux, store ToolUsageStore) {
	registerToolsWithNow(mux, store, func() time.Time { return time.Now().UTC() })
}

func registerToolsWithNow(mux *http.ServeMux, store ToolUsageStore, nowFn func() time.Time) {
	mux.Handle("GET /api/inspect/tools/stats", inspectorResponse(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		period := strings.TrimSpace(r.URL.Query().Get("period"))
		if period == "" {
			period = defaultToolsPeriod
		}
		now := nowFn().UTC()
		queryFrom, queryTo, periodStart, periodEnd, ok := resolveToolStatsWindow(period, now)
		if !ok {
			fail(w, 400)
			return
		}
		var records []ToolUsageRecord
		if store != nil {
			var err error
			records, err = store.InspectToolUsage(r.Context(), queryFrom, queryTo)
			if err != nil {
				fail(w, 500)
				return
			}
		}
		report := computeToolStatsReport(period, records, periodStart, periodEnd, now)
		write(w, report)
	})))
}

func resolveToolStatsWindow(period string, now time.Time) (queryFrom, queryTo time.Time, periodStart, periodEnd *time.Time, ok bool) {
	now = now.UTC()
	todayUTC := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	switch period {
	case "24h":
		from := now.Add(-24 * time.Hour)
		to := now
		return from, to.Add(time.Nanosecond), &from, &to, true
	case "7d":
		from := todayUTC.AddDate(0, 0, -6)
		to := todayUTC.AddDate(0, 0, 1)
		return from, to, &from, &to, true
	case "30d":
		from := todayUTC.AddDate(0, 0, -29)
		to := todayUTC.AddDate(0, 0, 1)
		return from, to, &from, &to, true
	case "all":
		return time.Time{}, time.Time{}, nil, nil, true
	default:
		return time.Time{}, time.Time{}, nil, nil, false
	}
}

func computeToolStatsReport(
	period string,
	records []ToolUsageRecord,
	periodStart, periodEnd *time.Time,
	now time.Time,
) ToolStatsReport {
	now = now.UTC()
	bucketUnit := "day"
	if period == "24h" {
		bucketUnit = "hour"
	}
	report := ToolStatsReport{
		Period:           period,
		PeriodStart:      periodStart,
		PeriodEnd:        periodEnd,
		AvailablePeriods: append([]string(nil), validToolPeriods...),
		ByTool:           []ToolBreakdown{},
		ByTrigger:        []ToolTriggerBreakdown{},
		Timeline:         []ToolTimelinePoint{},
		BucketUnit:       bucketUnit,
		RecentFailures:   []ToolFailureEvent{},
	}

	type toolAcc struct {
		breakdown     ToolBreakdown
		durationSumMs int64
		durationCount int
	}
	toolMap := map[string]*toolAcc{}

	triggerOrder := []string{"message", "task", "initiative", "coding", "unknown"}
	triggerMap := map[string]*ToolTriggerBreakdown{}
	for _, tr := range triggerOrder {
		triggerMap[tr] = &ToolTriggerBreakdown{Trigger: tr}
	}

	timelineMap := map[string]*ToolTimelinePoint{}
	var totalDurationMs int64
	var totalDurationCount int
	var oldest, newest time.Time

	for _, rec := range records {
		report.Totals.TotalCalls++

		name := strings.TrimSpace(rec.Name)
		if name == "" {
			name = "unknown"
		}
		acc, ok := toolMap[name]
		if !ok {
			acc = &toolAcc{breakdown: ToolBreakdown{Name: name}}
			toolMap[name] = acc
		}
		acc.breakdown.TotalCalls++

		trigKey := strings.TrimSpace(rec.Trigger)
		if _, ok := triggerMap[trigKey]; !ok {
			trigKey = "unknown"
		}
		tb := triggerMap[trigKey]
		tb.TotalCalls++

		startedAt := rec.StartedAt.UTC()
		if !startedAt.IsZero() {
			if oldest.IsZero() || startedAt.Before(oldest) {
				oldest = startedAt
			}
			if newest.IsZero() || startedAt.After(newest) {
				newest = startedAt
			}
			if acc.breakdown.LastCalledAt == nil || startedAt.After(*acc.breakdown.LastCalledAt) {
				ts := startedAt
				acc.breakdown.LastCalledAt = &ts
			}
		}

		var pt *ToolTimelinePoint
		if !startedAt.IsZero() {
			bucketKey := toolTimelineBucketKey(startedAt, bucketUnit)
			pt, ok = timelineMap[bucketKey]
			if !ok {
				pt = &ToolTimelinePoint{Bucket: bucketKey}
				timelineMap[bucketKey] = pt
			}
			pt.Total++
		}

		var durationMs *int64
		if rec.EndedAt != nil && !rec.EndedAt.IsZero() && !startedAt.IsZero() {
			ended := rec.EndedAt.UTC()
			if !ended.Before(startedAt) {
				ms := ended.Sub(startedAt).Milliseconds()
				durationMs = &ms
				totalDurationMs += ms
				totalDurationCount++
				acc.durationSumMs += ms
				acc.durationCount++
			}
		}

		switch strings.TrimSpace(rec.Status) {
		case "completed":
			report.Totals.SucceededCalls++
			acc.breakdown.SucceededCalls++
			tb.SucceededCalls++
			if pt != nil {
				pt.Succeeded++
			}
		case "failed":
			report.Totals.FailedCalls++
			acc.breakdown.FailedCalls++
			tb.FailedCalls++
			if pt != nil {
				pt.Failed++
			}
			var endedCopy *time.Time
			if rec.EndedAt != nil && !rec.EndedAt.IsZero() {
				e := rec.EndedAt.UTC()
				endedCopy = &e
			}
			report.RecentFailures = append(report.RecentFailures, ToolFailureEvent{
				TraceID:    rec.TraceID,
				SessionID:  rec.SessionID,
				StartedAt:  startedAt,
				EndedAt:    endedCopy,
				DurationMs: durationMs,
				Name:       name,
				Status:     "failed",
				Trigger:    trigKey,
			})
		case "cancelled":
			report.Totals.CancelledCalls++
			acc.breakdown.CancelledCalls++
			if pt != nil {
				pt.Other++
			}
		case "running":
			report.Totals.RunningCalls++
			acc.breakdown.RunningCalls++
			if pt != nil {
				pt.Other++
			}
		default:
			report.Totals.UnknownCalls++
			acc.breakdown.UnknownCalls++
			if pt != nil {
				pt.Other++
			}
		}
	}

	report.Totals.UniqueTools = len(toolMap)
	if resolved := report.Totals.SucceededCalls + report.Totals.FailedCalls; resolved > 0 {
		rate := round1(float64(report.Totals.SucceededCalls) * 100 / float64(resolved))
		report.Totals.SuccessRatePercent = &rate
	}
	if totalDurationCount > 0 {
		avg := int64(math.Round(float64(totalDurationMs) / float64(totalDurationCount)))
		report.Totals.AvgDurationMs = &avg
	}

	report.ByTool = make([]ToolBreakdown, 0, len(toolMap))
	for _, acc := range toolMap {
		item := acc.breakdown
		if report.Totals.TotalCalls > 0 {
			item.SharePercent = round1(float64(item.TotalCalls) * 100 / float64(report.Totals.TotalCalls))
		}
		if resolved := item.SucceededCalls + item.FailedCalls; resolved > 0 {
			rate := round1(float64(item.SucceededCalls) * 100 / float64(resolved))
			item.SuccessRatePercent = &rate
		}
		if acc.durationCount > 0 {
			avg := int64(math.Round(float64(acc.durationSumMs) / float64(acc.durationCount)))
			item.AvgDurationMs = &avg
		}
		report.ByTool = append(report.ByTool, item)
	}
	sort.Slice(report.ByTool, func(i, j int) bool {
		if report.ByTool[i].TotalCalls != report.ByTool[j].TotalCalls {
			return report.ByTool[i].TotalCalls > report.ByTool[j].TotalCalls
		}
		if report.ByTool[i].FailedCalls != report.ByTool[j].FailedCalls {
			return report.ByTool[i].FailedCalls > report.ByTool[j].FailedCalls
		}
		return report.ByTool[i].Name < report.ByTool[j].Name
	})

	for _, tr := range triggerOrder {
		tb := triggerMap[tr]
		if report.Totals.TotalCalls > 0 {
			tb.SharePercent = round1(float64(tb.TotalCalls) * 100 / float64(report.Totals.TotalCalls))
		}
		if tr == "unknown" && tb.TotalCalls == 0 {
			continue
		}
		report.ByTrigger = append(report.ByTrigger, *tb)
	}

	if len(report.RecentFailures) > 1 {
		sort.Slice(report.RecentFailures, func(i, j int) bool {
			if !report.RecentFailures[i].StartedAt.Equal(report.RecentFailures[j].StartedAt) {
				return report.RecentFailures[i].StartedAt.After(report.RecentFailures[j].StartedAt)
			}
			return report.RecentFailures[i].TraceID > report.RecentFailures[j].TraceID
		})
	}
	if len(report.RecentFailures) > maxRecentToolFailures {
		report.RecentFailures = report.RecentFailures[:maxRecentToolFailures]
	}

	// Build contiguous timeline series.
	switch period {
	case "24h":
		if periodStart != nil && periodEnd != nil {
			startHour := periodStart.UTC().Truncate(time.Hour)
			endHour := periodEnd.UTC().Truncate(time.Hour)
			for h := startHour; !h.After(endHour); h = h.Add(time.Hour) {
				key := toolTimelineBucketKey(h, "hour")
				if pt, ok := timelineMap[key]; ok {
					report.Timeline = append(report.Timeline, *pt)
				} else {
					report.Timeline = append(report.Timeline, ToolTimelinePoint{Bucket: key})
				}
			}
		}
	case "7d", "30d":
		if periodStart != nil && periodEnd != nil {
			lastDay := periodEnd.UTC().AddDate(0, 0, -1)
			for d := periodStart.UTC(); !d.After(lastDay); d = d.AddDate(0, 0, 1) {
				key := toolTimelineBucketKey(d, "day")
				if pt, ok := timelineMap[key]; ok {
					report.Timeline = append(report.Timeline, *pt)
				} else {
					report.Timeline = append(report.Timeline, ToolTimelinePoint{Bucket: key})
				}
			}
		}
	case "all":
		if !oldest.IsZero() && !newest.IsZero() {
			o, n := oldest, newest
			report.PeriodStart = &o
			report.PeriodEnd = &n
			oldDay := time.Date(oldest.Year(), oldest.Month(), oldest.Day(), 0, 0, 0, 0, time.UTC)
			newDay := time.Date(newest.Year(), newest.Month(), newest.Day(), 0, 0, 0, 0, time.UTC)
			spanDays := int(newDay.Sub(oldDay)/(24*time.Hour)) + 1
			startDay := oldDay
			if spanDays > maxDailyWindowDays {
				startDay = newDay.AddDate(0, 0, -(maxDailyWindowDays - 1))
				report.TimelineWindowDays = maxDailyWindowDays
			}
			for d := startDay; !d.After(newDay); d = d.AddDate(0, 0, 1) {
				key := toolTimelineBucketKey(d, "day")
				if pt, ok := timelineMap[key]; ok {
					report.Timeline = append(report.Timeline, *pt)
				} else {
					report.Timeline = append(report.Timeline, ToolTimelinePoint{Bucket: key})
				}
			}
		}
	}

	return report
}

func toolTimelineBucketKey(t time.Time, unit string) string {
	t = t.UTC()
	if unit == "hour" {
		return t.Truncate(time.Hour).Format("2006-01-02T15:00Z")
	}
	return t.Format("2006-01-02")
}
