/**
 * Cron -> task mapping for the AlphaDesk scheduler Worker.
 *
 * The Worker runs on a single Cloudflare Cron Trigger (every 15 minutes UTC on
 * weekdays, POLLING_CRON below) because the Workers Free plan allows only five
 * cron triggers per account and four were already used by other Workers.
 * Every 15-minute tick is a cheap no-op unless its scheduled IST wall-clock
 * time is one of the slots (IST = UTC+5:30, no DST, so all align with
 * quarter-hour UTC ticks):
 *   08:30 IST  morning report (workflow_dispatch)        03:00 UTC
 *   16:15 IST  prelim report  (workflow_dispatch)        10:45 UTC
 *   19:30 IST  ingestion daily (wake instabox trigger)   14:00 UTC
 *   19:45 IST  ingestion flows (wake instabox trigger)   14:15 UTC
 *   20:00 IST  final report   (workflow_dispatch)        14:30 UTC
 *
 * The direct report-cron expressions are also accepted so the Worker can be
 * moved back to separate triggers later without a code change.
 */

export const POLLING_CRON = "*/15 * * * 1-5";

export const REPORT_SLOTS_IST = Object.freeze({
  "08:30": "morning",
  "16:15": "prelim",
  "20:00": "final",
});

export const INGEST_SLOTS_IST = Object.freeze({
  "19:30": "daily",
  "19:45": "flows",
});

export const DIRECT_SCHEDULES = Object.freeze({
  "0 3 * * 1-5": "morning",
  "45 10 * * 1-5": "prelim",
  "30 14 * * 1-5": "final",
});

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/**
 * Resolve the task and IST calendar date for a cron invocation.
 *
 * Uses the trigger's scheduled time rather than the actual execution clock, so
 * even a late invocation still targets the intended slot/date instead of
 * rolling over to the next day after midnight.
 *
 * @param {string} cron Cron expression from the scheduled event.
 * @param {number} scheduledTimeMs Epoch milliseconds of the scheduled trigger.
 * @returns {
 *   | {kind: "report", reportType: "morning" | "prelim" | "final", reportDate: string}
 *   | {kind: "ingest", task: "daily" | "flows", reportDate: string}
 *   | null
 * } Null means the polling tick is not one of the scheduled slots (expected no-op).
 */
export function resolveScheduledDispatch(cron, scheduledTimeMs) {
  const directType = DIRECT_SCHEDULES[cron];
  if (!directType && cron !== POLLING_CRON) {
    throw new Error(`Unsupported cron trigger: ${cron}`);
  }
  if (!Number.isFinite(scheduledTimeMs)) {
    throw new Error(`Invalid scheduledTime: ${scheduledTimeMs}`);
  }
  const ist = new Date(scheduledTimeMs + IST_OFFSET_MS);
  const reportDate = ist.toISOString().slice(0, 10);
  if (directType) {
    return { kind: "report", reportType: directType, reportDate };
  }
  const hhmm =
    `${String(ist.getUTCHours()).padStart(2, "0")}:` +
    `${String(ist.getUTCMinutes()).padStart(2, "0")}`;
  const reportType = REPORT_SLOTS_IST[hhmm];
  if (reportType) {
    return { kind: "report", reportType, reportDate };
  }
  const task = INGEST_SLOTS_IST[hhmm];
  if (task) {
    return { kind: "ingest", task, reportDate };
  }
  return null;
}
