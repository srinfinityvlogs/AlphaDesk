/**
 * Cron -> task mapping for the AlphaDesk scheduler Worker.
 *
 * The Worker runs on a single Cloudflare Cron Trigger (every 15 minutes UTC,
 * every day, POLLING_CRON below) because the Workers Free plan allows only
 * five cron triggers per account and four were already used by other Workers.
 * Every 15-minute tick is a cheap no-op unless its scheduled IST wall-clock
 * time is one of the slots (IST = UTC+5:30, no DST, so all align with
 * quarter-hour UTC ticks):
 *   Mon-Fri 08:30 IST  morning report (workflow_dispatch)        03:00 UTC
 *   Mon-Fri 16:15 IST  prelim report  (workflow_dispatch)        10:45 UTC
 *   Mon-Fri 19:30 IST  ingestion daily (wake instabox trigger)   14:00 UTC
 *   Mon-Fri 19:45 IST  ingestion flows (wake instabox trigger)   14:15 UTC
 *   Mon-Fri 20:00 IST  final report   (workflow_dispatch)        14:30 UTC
 *   Mon-Fri 20:15 IST  ingestion desk  (wake instabox trigger)   14:45 UTC
 *   Sat     10:00 IST  ingestion weekly (instabox: backup, valuations, studies)
 *   Sun 1-7 09:00 IST  ingestion prune  (first Sunday: prune-db --vacuum)
 *
 * The direct report-cron expressions are also accepted so the Worker can be
 * moved back to separate triggers later without a code change.
 */

export const POLLING_CRON = "*/15 * * * *";

export const REPORT_SLOTS_IST = Object.freeze({
  "08:30": "morning",
  "16:15": "prelim",
  "20:00": "final",
});

export const INGEST_SLOTS_IST = Object.freeze({
  "19:30": "daily",
  "19:45": "flows",
  "20:15": "desk",
});

export const WEEKEND_INGEST_SLOTS_IST = Object.freeze({
  // IST weekday 6 = Saturday
  6: Object.freeze({
    "10:00": "weekly",
  }),
  // IST weekday 0 = Sunday; day-of-month <= 7 = first Sunday
  0: Object.freeze({
    "09:00": "prune",
  }),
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
 *   | {kind: "ingest", task: "daily" | "flows" | "desk" | "weekly" | "prune", reportDate: string}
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
  const weekday = ist.getUTCDay(); // 0 Sun .. 6 Sat in IST
  const dayOfMonth = ist.getUTCDate();
  const hhmm =
    `${String(ist.getUTCHours()).padStart(2, "0")}:` +
    `${String(ist.getUTCMinutes()).padStart(2, "0")}`;

  if (weekday >= 1 && weekday <= 5) {
    const reportType = REPORT_SLOTS_IST[hhmm];
    if (reportType) {
      return { kind: "report", reportType, reportDate };
    }
    const task = INGEST_SLOTS_IST[hhmm];
    if (task) {
      return { kind: "ingest", task, reportDate };
    }
  }

  if (weekday === 6) {
    const task = WEEKEND_INGEST_SLOTS_IST[6][hhmm];
    if (task) {
      return { kind: "ingest", task, reportDate };
    }
  }

  if (weekday === 0 && dayOfMonth <= 7) {
    const task = WEEKEND_INGEST_SLOTS_IST[0][hhmm];
    if (task) {
      return { kind: "ingest", task, reportDate };
    }
  }

  return null;
}
