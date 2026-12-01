import {
  test,
  expect,
} from "../../../../../docs/node_modules/@playwright/test/index.mjs";

const report7d = {
  period: "7d",
  period_start: "2026-11-25T00:00:00Z",
  period_end: "2026-12-02T00:00:00Z",
  available_periods: ["24h", "7d", "30d", "all"],
  totals: {
    total_calls: 42,
    unique_tools: 4,
    succeeded_calls: 37,
    failed_calls: 3,
    cancelled_calls: 1,
    running_calls: 1,
    success_rate_percent: 92.5,
    avg_duration_ms: 840,
  },
  by_tool: [
    {
      name: "web_search",
      total_calls: 20,
      succeeded_calls: 19,
      failed_calls: 1,
      cancelled_calls: 0,
      running_calls: 0,
      share_percent: 47.6,
      success_rate_percent: 95.0,
      avg_duration_ms: 620,
      last_called_at: "2026-12-01T14:15:00Z",
    },
    {
      name: "memory_search",
      total_calls: 12,
      succeeded_calls: 12,
      failed_calls: 0,
      cancelled_calls: 0,
      running_calls: 0,
      share_percent: 28.6,
      success_rate_percent: 100.0,
      avg_duration_ms: 85,
      last_called_at: "2026-12-01T13:50:00Z",
    },
    {
      name: "computer_exec",
      total_calls: 8,
      succeeded_calls: 6,
      failed_calls: 2,
      cancelled_calls: 0,
      running_calls: 0,
      share_percent: 19.0,
      success_rate_percent: 75.0,
      avg_duration_ms: 2450,
      last_called_at: "2026-12-01T12:10:00Z",
    },
    {
      name: "web_read",
      total_calls: 2,
      succeeded_calls: 0,
      failed_calls: 0,
      cancelled_calls: 1,
      running_calls: 1,
      share_percent: 4.8,
      last_called_at: "2026-12-01T11:00:00Z",
    },
  ],
  by_trigger: [
    { trigger: "message", total_calls: 30, succeeded_calls: 28, failed_calls: 1, share_percent: 71.4 },
    { trigger: "task", total_calls: 8, succeeded_calls: 6, failed_calls: 2, share_percent: 19.0 },
    { trigger: "initiative", total_calls: 2, succeeded_calls: 2, failed_calls: 0, share_percent: 4.8 },
    { trigger: "coding", total_calls: 2, succeeded_calls: 1, failed_calls: 0, share_percent: 4.8 },
  ],
  timeline: [
    { bucket: "2026-11-25", total: 4, succeeded: 4, failed: 0, other: 0 },
    { bucket: "2026-11-26", total: 6, succeeded: 6, failed: 0, other: 0 },
    { bucket: "2026-11-27", total: 0, succeeded: 0, failed: 0, other: 0 },
    { bucket: "2026-11-28", total: 7, succeeded: 6, failed: 1, other: 0 },
    { bucket: "2026-11-29", total: 5, succeeded: 5, failed: 0, other: 0 },
    { bucket: "2026-11-30", total: 9, succeeded: 8, failed: 1, other: 0 },
    { bucket: "2026-12-01", total: 11, succeeded: 8, failed: 1, other: 2 },
  ],
  bucket_unit: "day",
  recent_failures: [
    {
      trace_id: "trace-exec-fail",
      session_id: "sess-1",
      started_at: "2026-12-01T12:10:00Z",
      ended_at: "2026-12-01T12:10:03Z",
      duration_ms: 3000,
      name: "computer_exec",
      status: "failed",
      trigger: "task",
    },
    {
      trace_id: "trace-search-fail",
      session_id: "sess-2",
      started_at: "2026-11-30T09:20:00Z",
      ended_at: "2026-11-30T09:20:01Z",
      duration_ms: 1000,
      name: "web_search",
      status: "failed",
      trigger: "message",
    },
  ],
};

const report24h = {
  period: "24h",
  period_start: "2026-11-30T15:00:00Z",
  period_end: "2026-12-01T15:00:00Z",
  available_periods: ["24h", "7d", "30d", "all"],
  totals: {
    total_calls: 11,
    unique_tools: 2,
    succeeded_calls: 10,
    failed_calls: 1,
    cancelled_calls: 0,
    running_calls: 0,
    success_rate_percent: 90.9,
    avg_duration_ms: 510,
  },
  by_tool: [
    {
      name: "web_search",
      total_calls: 8,
      succeeded_calls: 8,
      failed_calls: 0,
      cancelled_calls: 0,
      running_calls: 0,
      share_percent: 72.7,
      success_rate_percent: 100.0,
      avg_duration_ms: 480,
      last_called_at: "2026-12-01T14:15:00Z",
    },
    {
      name: "computer_exec",
      total_calls: 3,
      succeeded_calls: 2,
      failed_calls: 1,
      cancelled_calls: 0,
      running_calls: 0,
      share_percent: 27.3,
      success_rate_percent: 66.7,
      avg_duration_ms: 590,
      last_called_at: "2026-12-01T12:10:00Z",
    },
  ],
  by_trigger: [
    { trigger: "message", total_calls: 8, succeeded_calls: 8, failed_calls: 0, share_percent: 72.7 },
    { trigger: "task", total_calls: 3, succeeded_calls: 2, failed_calls: 1, share_percent: 27.3 },
    { trigger: "initiative", total_calls: 0, succeeded_calls: 0, failed_calls: 0, share_percent: 0 },
    { trigger: "coding", total_calls: 0, succeeded_calls: 0, failed_calls: 0, share_percent: 0 },
  ],
  timeline: [
    { bucket: "2026-12-01T12:00Z", total: 3, succeeded: 2, failed: 1, other: 0 },
    { bucket: "2026-12-01T13:00Z", total: 0, succeeded: 0, failed: 0, other: 0 },
    { bucket: "2026-12-01T14:00Z", total: 8, succeeded: 8, failed: 0, other: 0 },
  ],
  bucket_unit: "hour",
  recent_failures: [
    {
      trace_id: "trace-exec-fail",
      session_id: "sess-1",
      started_at: "2026-12-01T12:10:00Z",
      duration_ms: 3000,
      name: "computer_exec",
      status: "failed",
      trigger: "task",
    },
  ],
};

const emptyBoundedReport = {
  period: "30d",
  period_start: "2026-11-02T00:00:00Z",
  period_end: "2026-12-02T00:00:00Z",
  available_periods: ["24h", "7d", "30d", "all"],
  totals: {
    total_calls: 0,
    unique_tools: 0,
    succeeded_calls: 0,
    failed_calls: 0,
    cancelled_calls: 0,
    running_calls: 0,
  },
  by_tool: [],
  by_trigger: [],
  timeline: [],
  bucket_unit: "day",
  recent_failures: [],
};

const emptyAllReport = {
  period: "all",
  available_periods: ["24h", "7d", "30d", "all"],
  totals: {
    total_calls: 0,
    unique_tools: 0,
    succeeded_calls: 0,
    failed_calls: 0,
    cancelled_calls: 0,
    running_calls: 0,
  },
  by_tool: [],
  by_trigger: [],
  timeline: [],
  bucket_unit: "day",
  recent_failures: [],
};

async function mountRoutes(page, { byPeriod = {}, onReq } = {}) {
  await page.route("**/api/inspect/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/inspect/sessions") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ sessions: [], next_before: 0 }),
      });
      return;
    }
    if (url.pathname === "/api/inspect/tools/stats") {
      const period = url.searchParams.get("period") || "7d";
      onReq?.(period);
      const payload = byPeriod[period] ?? report7d;
      if (payload instanceof Error) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "Internal Server Error" }),
        });
        return;
      }
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
      return;
    }
    await route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: "Not Found" }),
    });
  });
}

const reportAll = {
  ...report7d,
  period: "all",
};

test("tools stats dashboard renders breakdown, timeline, failures, keyboard shortcuts, and mobile layout", async ({ page }) => {
  const seenPeriods = [];
  await mountRoutes(page, {
    byPeriod: {
      "24h": report24h,
      "7d": report7d,
      "30d": emptyBoundedReport,
      all: reportAll,
    },
    onReq: (p) => seenPeriods.push(p),
  });

  await page.goto("/inspect/");
  await page.locator("#nav-tools").click();
  await expect(page).toHaveURL(/#\/tools$/);
  await expect(page.locator("#nav-tools")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#tools-tab-7d")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#tools-total-badge")).toContainText("42 выз. · 4 инстр.");
  await expect(page.locator("#tools-stats-body")).toContainText("web_search");
  await expect(page.locator("#tools-stats-body")).toContainText("computer_exec");
  await expect(page.locator("#tools-stats-body")).toContainText("92,5%");
  await expect(page.locator("#tools-stats-body")).toContainText("840 мс");
  await expect(page.locator("#tools-stats-body")).toContainText("отм: 1 · не зав: 1");
  await expect(page.locator('a[href="#/session/sess-1?trace=trace-exec-fail"]')).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("tools-stats-desktop.png"),
    fullPage: true,
  });

  // Narrow mobile viewport must not overflow horizontally
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await page.screenshot({
    path: test.info().outputPath("tools-stats-mobile.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 1280, height: 800 });

  // Ctrl+K / Meta+K focuses the tool filter and filters rows live without extra API call
  const reqCountBeforeFilter = seenPeriods.length;
  await page.keyboard.press("Control+KeyK");
  await expect(page.locator("#tools-filter")).toBeFocused();
  await page.keyboard.type("computer");
  await expect(page.locator("#tools-table-count")).toHaveText("1 из 4");
  await expect(page.locator(".tools-breakdown-table tbody tr")).toHaveCount(1);
  await expect(page.locator(".tools-breakdown-table")).toContainText("computer_exec");
  expect(seenPeriods.length).toBe(reqCountBeforeFilter);

  // Alt+R refreshes while preserving open timeline table, filter draft, and focus
  const summary = page.locator("#tools-timeline-table > summary");
  await summary.click();
  await expect(page.locator("#tools-timeline-table")).toHaveAttribute("open", "");
  await page.locator("#tools-filter").focus();
  await page.keyboard.press("Alt+KeyR");
  await expect.poll(() => seenPeriods.length).toBeGreaterThan(reqCountBeforeFilter);
  await expect(page.locator("#tools-stats-body")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#tools-timeline-table")).toHaveAttribute("open", "");
  await expect(page.locator("#tools-filter")).toHaveValue("computer");
  await expect(page.locator("#tools-filter")).toBeFocused();

  // Filter with no matches offers clear button and restores focus on clear
  await page.locator("#tools-filter").fill("nonexistent_tool");
  await expect(page.locator("#tools-filter-clear")).toBeVisible();
  await page.locator("#tools-filter-clear").click();
  await expect(page.locator("#tools-filter")).toHaveValue("");
  await expect(page.locator("#tools-filter")).toBeFocused();
  await expect(page.locator(".tools-breakdown-table tbody tr")).toHaveCount(4);

  // Alt+1 from non-input element switches to 24h hourly view and focuses tab
  await page.locator("#tools-tab-7d").focus();
  await page.keyboard.press("Alt+Digit1");
  await expect(page.locator("#tools-tab-24h")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#tools-tab-24h")).toBeFocused();
  await expect(page).toHaveURL(/#\/tools\?period=24h$/);
  await expect(page.locator("#tools-stats-body")).toContainText("Динамика вызовов по часам");
  await expect(page.locator("#tools-total-badge")).toContainText("11 выз. · 2 инстр.");

  // ArrowRight moves to 7d, ArrowRight again to 30d (empty bounded period with action to open all)
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#tools-tab-7d")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#tools-tab-30d")).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/#\/tools\?period=30d$/);
  await expect(page.locator("#tools-stats-body")).toContainText("вызовов инструментов не найдено");
  await page.locator('#tools-stats-body button[data-tools-period="all"]').click();
  await expect(page.locator("#tools-stats-body")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#tools-tab-all")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#tools-tab-all")).toBeFocused();
  await expect(page).toHaveURL(/#\/tools\?period=all$/);

  // Home/End on tablist jump to first (24h) and last (all) periods
  await page.keyboard.press("Home");
  await expect(page.locator("#tools-stats-body")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#tools-tab-24h")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(page.locator("#tools-stats-body")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#tools-tab-all")).toHaveAttribute("aria-selected", "true");
});

test("tools stats handles empty all-time dataset, error state, stale badge reset, Ctrl+K stay, and IME/repeat guards", async ({ page }) => {
  const seenPeriods = [];
  await mountRoutes(page, {
    byPeriod: {
      all: emptyAllReport,
      "7d": report7d,
      "24h": new Error("db error"),
    },
    onReq: (p) => seenPeriods.push(p),
  });

  // Empty all-time dataset shows explicit message without misleading button
  await page.goto("/inspect/#/tools?period=all");
  await expect(page.locator("#tools-stats-body")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#tools-total-badge")).toHaveText("Нет вызовов");
  await expect(page.locator("#tools-stats-body")).toContainText("Вызовов инструментов пока нет.");
  await expect(page.locator('#tools-stats-body button[data-tools-period="all"]')).toHaveCount(0);

  // Ctrl+K on empty Tools state must keep the user on Tools (no fallthrough to sessions)
  await page.keyboard.press("Control+KeyK");
  await expect(page).toHaveURL(/#\/tools\?period=all$/);
  await expect(page.locator("#nav-tools")).toHaveAttribute("aria-current", "page");

  // IME composition and key repeat must not trigger period shortcuts
  await page.evaluate(() => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        code: "Digit1",
        altKey: true,
        isComposing: true,
        bubbles: true,
      }),
    );
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        code: "Digit1",
        altKey: true,
        repeat: true,
        bubbles: true,
      }),
    );
  });
  await expect(page.locator("#tools-tab-all")).toHaveAttribute("aria-selected", "true");

  // Switching from populated 7d to failing 24h clears previous badge to "Недоступно"
  await page.locator("#tools-tab-7d").click();
  await expect(page.locator("#tools-stats-body")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#tools-total-badge")).toContainText("42 выз. · 4 инстр.");
  await page.locator("#tools-tab-24h").click();
  await expect(page.locator("#tools-stats-body")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#tools-stats-error")).toBeVisible();
  await expect(page.locator("#tools-total-badge")).toHaveText("Недоступно");
  await expect(page.locator("#tools-stats-body")).toContainText("Не удалось загрузить статистику вызовов инструментов");

  // Ctrl+K on error Tools state stays on Tools
  await page.keyboard.press("Control+KeyK");
  await expect(page).toHaveURL(/#\/tools\?period=24h$/);

  // Failed Alt+R refresh must retry and must not announce "Данные обновлены"
  await page.evaluate(() => {
    document.querySelector("#announce").textContent = "";
  });
  const countBeforeRetry = seenPeriods.length;
  await page.keyboard.press("Alt+KeyR");
  await expect.poll(() => seenPeriods.length).toBeGreaterThan(countBeforeRetry);
  await expect(page.locator("#tools-stats-body")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#announce")).not.toContainText("Данные обновлены");
});
