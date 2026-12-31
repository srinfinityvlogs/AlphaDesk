/**
 * Cron -> report edition mapping for the AlphaDesk report scheduler.
 *
 * The Worker runs on a single Cloudflare Cron Trigger (every 15 minutes UTC on
 * weekdays, POLLING_CRON below) because the Workers Free plan allows only five
 * cron triggers per account and four were already used by other Workers.
 * Every 15-minute tick is a cheap no-op unless its scheduled IST wall-clock
 * time is one of the three slots:
 *   08:30 IST morning pre-market
 *   16:15 IST preliminary post-market
 *   20:00 IST final post-market
 * (IST = UTC+5:30, no DST, so all three align with quarter-hour UTC ticks.)
 *
 * The direct expressions are also accepted so the Worker can be moved back to
 * three separate triggers later without a code change.
 */

export const POLLING_CRON = "*/15 * * * 1-5";

export const REPORT_SLOTS_IST = Object.freeze({
  "08:30": "morning",
  "16:15": "prelim",
  "20:00": "final",
});

export const DIRECT_SCHEDULES = Object.freeze({
  "0 3 * * 1-5": "morning",
  "45 10 * * 1-5": "prelim",
  "30 14 * * 1-5": "final",
});

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/**
 * Resolve the edition and IST calendar date for a cron invocation.
 *
 * Uses the trigger's scheduled time rather than the actual execution clock, so
 * even a late invocation still targets the intended slot/date instead of
 * rolling over to the next day after midnight.
 *
 * @param {string} cron Cron expression from the scheduled event.
 * @param {number} scheduledTimeMs Epoch milliseconds of the scheduled trigger.
 * @returns {{reportType: "morning" | "prelim" | "final", reportDate: string} | null}
 *   Null means the polling tick is not one of the three report slots (expected no-op).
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
    return { reportType: directType, reportDate };
  }
  const hhmm =
    `${String(ist.getUTCHours()).padStart(2, "0")}:` +
    `${String(ist.getUTCMinutes()).padStart(2, "0")}`;
  const reportType = REPORT_SLOTS_IST[hhmm];
  if (!reportType) {
    return null;
  }
  return { reportType, reportDate };
}
