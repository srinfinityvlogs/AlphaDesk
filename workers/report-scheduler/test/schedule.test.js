import assert from "node:assert/strict";
import { test } from "node:test";

import worker, { dispatchReport, triggerIngest } from "../src/index.js";
import {
  DIRECT_SCHEDULES,
  POLLING_CRON,
  isIntradaySlot,
  resolveScheduledDispatch,
} from "../src/schedule.js";

const ENV = {
  GITHUB_REPO: "srinfinityvlogs/AlphaDesk",
  GITHUB_REF: "main",
  WORKFLOW_FILE: "reports.yml",
  GITHUB_TOKEN: "test-token",
  INGEST_URL: "https://example.instabox.tech",
  INGEST_TOKEN: "ingest-test-token",
};

test("polling cron dispatches the three IST report slots with the IST date", () => {
  // 2026-12-31 03:00 UTC = 08:30 IST same day
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2026-12-31T03:00:00Z")),
    { kind: "report", reportType: "morning", reportDate: "2026-12-31" },
  );
  // 2026-12-31 10:45 UTC = 16:15 IST same day
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2026-12-31T10:45:00Z")),
    { kind: "report", reportType: "prelim", reportDate: "2026-12-31" },
  );
  // 2026-12-31 14:30 UTC = 20:00 IST same day
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2026-12-31T14:30:00Z")),
    { kind: "report", reportType: "final", reportDate: "2026-12-31" },
  );
});

test("polling cron triggers the three IST weekday ingestion slots", () => {
  // 14:00 UTC = 19:30 IST -> daily ingestion
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2026-12-31T14:00:00Z")),
    { kind: "ingest", task: "daily", reportDate: "2026-12-31" },
  );
  // 14:15 UTC = 19:45 IST -> flows ingestion
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2026-12-31T14:15:00Z")),
    { kind: "ingest", task: "flows", reportDate: "2026-12-31" },
  );
  // 14:45 UTC = 20:15 IST -> desk (deals, check-alerts, concalls)
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2026-12-31T14:45:00Z")),
    { kind: "ingest", task: "desk", reportDate: "2026-12-31" },
  );
});

test("polling cron triggers weekday intraday breadth samples every 5 minutes 09:15-15:30 IST", () => {
  // 2027-01-01 is a Friday; 03:45 UTC = 09:15 IST -> first intraday slot
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2027-01-01T03:45:00Z")),
    { kind: "ingest", task: "intraday", reportDate: "2027-01-01" },
  );
  // 05:35 UTC = 11:05 IST -> a mid-session 5-minute slot
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2027-01-01T05:35:00Z")),
    { kind: "ingest", task: "intraday", reportDate: "2027-01-01" },
  );
  // 10:00 UTC = 15:30 IST -> final slot of the session
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2027-01-01T10:00:00Z")),
    { kind: "ingest", task: "intraday", reportDate: "2027-01-01" },
  );
  // Outside the session / on weekends there is no intraday sample
  assert.equal(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2027-01-01T03:40:00Z")), // 09:10 IST
    null,
  );
  assert.equal(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2027-01-01T10:05:00Z")), // 15:35 IST
    null,
  );
  assert.equal(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2027-01-02T05:35:00Z")), // Saturday
    null,
  );
  assert.equal(isIntradaySlot("09:15"), true);
  assert.equal(isIntradaySlot("15:30"), true);
  assert.equal(isIntradaySlot("15:35"), false);
  assert.equal(isIntradaySlot("09:10"), false);
});

test("polling cron triggers Saturday weekly ops/report and first-Sunday monthly prune", () => {
  // 2027-01-02 is a Saturday; 00:30 UTC = 06:00 IST -> weekly maintenance
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2027-01-02T00:30:00Z")),
    { kind: "ingest", task: "weekly", reportDate: "2027-01-02" },
  );
  // 03:00 UTC = 08:30 IST -> weekly wrap report (engine keys it to Friday's session)
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2027-01-02T03:00:00Z")),
    { kind: "report", reportType: "weekly", reportDate: "2027-01-02" },
  );
  // 2027-01-03 is the first Sunday; 03:30 UTC = 09:00 IST -> monthly prune
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2027-01-03T03:30:00Z")),
    { kind: "ingest", task: "prune", reportDate: "2027-01-03" },
  );
  // Old 10:00 Saturday maintenance slot is no longer scheduled
  assert.equal(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2027-01-02T04:30:00Z")),
    null,
  );
  // Second Sunday (10 Jan 2027) is not a prune day
  assert.equal(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2027-01-10T03:30:00Z")),
    null,
  );
  // Weekday-only report/ingest slots do not fire on Saturday
  assert.equal(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2027-01-02T14:00:00Z")),
    null,
  );
  // First Sunday prune only at 09:00 IST
  assert.equal(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2027-01-03T04:30:00Z")),
    null,
  );
});

test("polling cron is a no-op at every other 5-minute tick", () => {
  for (const iso of [
    "2026-12-31T03:10:00Z", // 08:40 IST
    "2026-12-31T03:40:00Z", // 09:10 IST (pre-open)
    "2026-12-31T10:35:00Z", // 16:05 IST
    "2026-12-31T13:15:00Z", // 18:45 IST
    "2026-12-31T14:35:00Z", // 20:05 IST
    "2026-12-31T00:30:00Z", // 06:00 IST on a weekday
  ]) {
    assert.equal(resolveScheduledDispatch(POLLING_CRON, Date.parse(iso)), null, iso);
  }
});

test("direct cron expressions also map (future-proofing separate triggers)", () => {
  assert.equal(DIRECT_SCHEDULES["0 3 * * 1-5"], "morning");
  assert.equal(DIRECT_SCHEDULES["45 10 * * 1-5"], "prelim");
  assert.equal(DIRECT_SCHEDULES["30 14 * * 1-5"], "final");
  assert.equal(DIRECT_SCHEDULES["0 3 * * 6"], "weekly");
  assert.deepEqual(
    resolveScheduledDispatch("0 3 * * 1-5", Date.parse("2026-12-31T03:00:00Z")),
    { kind: "report", reportType: "morning", reportDate: "2026-12-31" },
  );
  assert.deepEqual(
    resolveScheduledDispatch("30 14 * * 1-5", Date.parse("2026-12-31T14:30:00Z")),
    { kind: "report", reportType: "final", reportDate: "2026-12-31" },
  );
  assert.deepEqual(
    resolveScheduledDispatch("0 3 * * 6", Date.parse("2027-01-02T03:00:00Z")),
    { kind: "report", reportType: "weekly", reportDate: "2027-01-02" },
  );
});

test("uses the scheduled trigger time for the IST date across UTC midnight", () => {
  // 20:30 UTC is already 02:00 IST the next day; the date must be the IST date.
  assert.deepEqual(
    resolveScheduledDispatch("30 14 * * 1-5", Date.parse("2026-12-31T20:30:00Z")),
    { kind: "report", reportType: "final", reportDate: "2027-01-01" },
  );
});

test("rejects unknown cron expressions and invalid times", () => {
  assert.throws(() => resolveScheduledDispatch("0 0 * * *", Date.now()), /Unsupported cron/);
  assert.throws(
    () => resolveScheduledDispatch(POLLING_CRON, Number.NaN),
    /Invalid scheduledTime/,
  );
});

test("dispatches the workflow with explicit edition, IST date and Telegram", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(null, { status: 204 });
  };
  const result = await dispatchReport(
    ENV,
    { reportType: "prelim", reportDate: "2026-12-31" },
    { fetchImpl },
  );

  assert.equal(result.dispatched, true);
  assert.equal(result.status, 204);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    "https://api.github.com/repos/srinfinityvlogs/AlphaDesk/actions/workflows/reports.yml/dispatches",
  );
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer test-token");
  assert.equal(calls[0].init.headers["X-GitHub-Api-Version"], "2022-11-28");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    ref: "main",
    inputs: {
      report_type: "prelim",
      report_date: "2026-12-31",
      send_telegram: "true",
    },
  });
});

test("retries transient failures and succeeds", async () => {
  let calls = 0;
  const waits = [];
  const fetchImpl = async () => {
    calls += 1;
    if (calls < 3) return new Response("busy", { status: 503 });
    return new Response(null, { status: 204 });
  };
  const result = await dispatchReport(
    ENV,
    { reportType: "morning", reportDate: "2026-12-31" },
    { fetchImpl, sleepImpl: async (ms) => waits.push(ms) },
  );
  assert.equal(result.dispatched, true);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [500, 1000]);
});

test("does not retry authentication failures", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response('{"message":"Bad credentials"}', { status: 401 });
  };
  await assert.rejects(
    dispatchReport(
      ENV,
      { reportType: "final", reportDate: "2026-12-31" },
      { fetchImpl, sleepImpl: async () => {} },
    ),
    /HTTP 401/,
  );
  assert.equal(calls, 1);
});

test("scheduled handler is a no-op outside the scheduled slots", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(null, { status: 204 });
  };
  try {
    const result = await worker.scheduled(
      {
        cron: POLLING_CRON,
        scheduledTime: Date.parse("2026-12-31T03:15:00Z"), // 08:45 IST
      },
      ENV,
      {},
    );
    assert.equal(result, undefined);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("scheduled handler dispatches the matching edition at a report slot", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(null, { status: 204 });
  };
  try {
    const result = await worker.scheduled(
      {
        cron: POLLING_CRON,
        scheduledTime: Date.parse("2026-12-31T14:30:00Z"), // 20:00 IST
      },
      ENV,
      {},
    );
    assert.equal(result.dispatched, true);
    assert.equal(result.reportType, "final");
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(calls[0].init.body), {
      ref: "main",
      inputs: {
        report_type: "final",
        report_date: "2026-12-31",
        send_telegram: "true",
      },
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("scheduled handler triggers instabox ingestion at the ingestion slots", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ accepted: true, log: "/data/log" }), {
      status: 202,
    });
  };
  try {
    const result = await worker.scheduled(
      {
        cron: POLLING_CRON,
        scheduledTime: Date.parse("2026-12-31T14:15:00Z"), // 19:45 IST
      },
      ENV,
      {},
    );
    assert.equal(result.triggered, true);
    assert.equal(result.task, "flows");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://example.instabox.tech/run");
    assert.equal(calls[0].init.headers.Authorization, "Bearer ingest-test-token");
    assert.deepEqual(JSON.parse(calls[0].init.body), { task: "flows" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("scheduled handler triggers instabox intraday sample at a session slot", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ accepted: true }), { status: 202 });
  };
  try {
    const result = await worker.scheduled(
      {
        cron: POLLING_CRON,
        scheduledTime: Date.parse("2027-01-01T03:45:00Z"), // 09:15 IST
      },
      ENV,
      {},
    );
    assert.equal(result.triggered, true);
    assert.equal(result.task, "intraday");
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(calls[0].init.body), { task: "intraday" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("triggerIngest posts the task and reads the accepted response", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ accepted: true, log: "/data/log" }), {
      status: 202,
    });
  };
  const result = await triggerIngest(
    ENV,
    { task: "daily", reportDate: "2026-12-31" },
    { fetchImpl },
  );
  assert.equal(result.triggered, true);
  assert.equal(result.status, 202);
  assert.equal(result.task, "daily");
  assert.equal(result.log, "/data/log");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://example.instabox.tech/run");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer ingest-test-token");
  assert.deepEqual(JSON.parse(calls[0].init.body), { task: "daily" });
});

test("triggerIngest retries transient failures and does not retry 401", async () => {
  let calls = 0;
  const waits = [];
  const retryFetch = async () => {
    calls += 1;
    if (calls < 3) return new Response("waking box", { status: 503 });
    return new Response(JSON.stringify({ accepted: true }), { status: 202 });
  };
  const result = await triggerIngest(
    ENV,
    { task: "daily", reportDate: "2026-12-31" },
    { fetchImpl: retryFetch, sleepImpl: async (ms) => waits.push(ms) },
  );
  assert.equal(result.triggered, true);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [500, 1000]);

  let authCalls = 0;
  await assert.rejects(
    triggerIngest(
      ENV,
      { task: "flows", reportDate: "2026-12-31" },
      {
        fetchImpl: async () => {
          authCalls += 1;
          return new Response('{"error":"Unauthorized"}', { status: 401 });
        },
        sleepImpl: async () => {},
      },
    ),
    /HTTP 401/,
  );
  assert.equal(authCalls, 1);
});

test("requires a configured repository, GitHub token, ingest URL and token", async () => {
  await assert.rejects(
    dispatchReport(
      { ...ENV, GITHUB_TOKEN: "" },
      { reportType: "final", reportDate: "2026-12-31" },
      { fetchImpl: async () => new Response(null, { status: 204 }) },
    ),
    /GITHUB_TOKEN/,
  );
  await assert.rejects(
    dispatchReport(
      { ...ENV, GITHUB_REPO: "" },
      { reportType: "final", reportDate: "2026-12-31" },
      { fetchImpl: async () => new Response(null, { status: 204 }) },
    ),
    /GITHUB_REPO/,
  );
  await assert.rejects(
    triggerIngest(
      { ...ENV, INGEST_URL: "" },
      { task: "daily", reportDate: "2026-12-31" },
      { fetchImpl: async () => new Response(null, { status: 202 }) },
    ),
    /INGEST_URL/,
  );
  await assert.rejects(
    triggerIngest(
      { ...ENV, INGEST_TOKEN: "" },
      { task: "daily", reportDate: "2026-12-31" },
      { fetchImpl: async () => new Response(null, { status: 202 }) },
    ),
    /INGEST_TOKEN/,
  );
});

test("health endpoint reports ingest and report scheduler configuration", async () => {
  const response = await worker.fetch(
    new Request("https://worker.example/health"),
    ENV,
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.token_configured, true);
  assert.deepEqual(body.ingest, { url_configured: true, token_configured: true });
  assert.equal(body.schedules_ist.report_weekly, "08:30 Sat");
  assert.equal(body.schedules_ist.ingest_daily, "19:30 Mon-Fri");
  assert.equal(body.schedules_ist.ingest_flows, "19:45 Mon-Fri");
  assert.equal(body.schedules_ist.ingest_desk, "20:15 Mon-Fri");
  assert.equal(body.schedules_ist.ingest_intraday, "09:15-15:30 every 5 min Mon-Fri");
  assert.equal(body.schedules_ist.ingest_weekly, "06:00 Sat");
  assert.equal(body.schedules_ist.ingest_prune, "09:00 first Sun");
});
