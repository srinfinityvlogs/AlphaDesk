import assert from "node:assert/strict";
import { test } from "node:test";

import worker, { dispatchReport } from "../src/index.js";
import {
  DIRECT_SCHEDULES,
  POLLING_CRON,
  resolveScheduledDispatch,
} from "../src/schedule.js";

const ENV = {
  GITHUB_REPO: "srinfinityvlogs/AlphaDesk",
  GITHUB_REF: "main",
  WORKFLOW_FILE: "reports.yml",
  GITHUB_TOKEN: "test-token",
};

test("polling cron dispatches the three IST report slots with the IST date", () => {
  // 2026-12-31 03:00 UTC = 08:30 IST same day
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2026-12-31T03:00:00Z")),
    { reportType: "morning", reportDate: "2026-12-31" },
  );
  // 2026-12-31 10:45 UTC = 16:15 IST same day
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2026-12-31T10:45:00Z")),
    { reportType: "prelim", reportDate: "2026-12-31" },
  );
  // 2026-12-31 14:30 UTC = 20:00 IST same day
  assert.deepEqual(
    resolveScheduledDispatch(POLLING_CRON, Date.parse("2026-12-31T14:30:00Z")),
    { reportType: "final", reportDate: "2026-12-31" },
  );
});

test("polling cron is a no-op at every other quarter-hour tick", () => {
  for (const iso of [
    "2026-12-31T03:15:00Z", // 08:45 IST
    "2026-12-31T10:30:00Z", // 16:00 IST
    "2026-12-31T14:15:00Z", // 19:45 IST
    "2026-12-31T14:45:00Z", // 20:15 IST
    "2026-12-31T00:30:00Z", // 06:00 IST
  ]) {
    assert.equal(resolveScheduledDispatch(POLLING_CRON, Date.parse(iso)), null, iso);
  }
});

test("direct cron expressions also map (future-proofing three triggers)", () => {
  assert.equal(DIRECT_SCHEDULES["0 3 * * 1-5"], "morning");
  assert.equal(DIRECT_SCHEDULES["45 10 * * 1-5"], "prelim");
  assert.equal(DIRECT_SCHEDULES["30 14 * * 1-5"], "final");
  assert.deepEqual(
    resolveScheduledDispatch("0 3 * * 1-5", Date.parse("2026-12-31T03:00:00Z")),
    { reportType: "morning", reportDate: "2026-12-31" },
  );
  assert.deepEqual(
    resolveScheduledDispatch("30 14 * * 1-5", Date.parse("2026-12-31T14:30:00Z")),
    { reportType: "final", reportDate: "2026-12-31" },
  );
});

test("uses the scheduled trigger time for the IST date across UTC midnight", () => {
  // 20:30 UTC is already 02:00 IST the next day; the date must be the IST date.
  assert.deepEqual(
    resolveScheduledDispatch("30 14 * * 1-5", Date.parse("2026-12-31T20:30:00Z")),
    { reportType: "final", reportDate: "2027-01-01" },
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

test("scheduled handler is a no-op outside the three report slots", async () => {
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

test("requires a configured repository and GitHub token", async () => {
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
});
