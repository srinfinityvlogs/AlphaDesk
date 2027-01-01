"use client";

import { Activity, Clock, RefreshCw } from "lucide-react";
import type { FreshnessRow, IntradayBreadthPayload } from "@/lib/queries";
import { cn, fmtDateIN, fmtIstStamp, fmtNum, fmtPct } from "@/lib/format";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { StatTile } from "@/components/ui/StatTile";
import { Callout } from "@/components/ui/StateViews";
import {
  IntradayBreadthChart,
  type IntradayChartPoint,
} from "@/components/charts/IntradayBreadthChart";

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

const CODE =
  "rounded bg-surface-muted px-1 py-0.5 font-mono text-[10.5px] text-ink";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function detailNum(d: Record<string, unknown> | null, key: string, fallback: number): number {
  const v = d?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function detailStr(d: Record<string, unknown> | null, key: string, fallback: string): string {
  const v = d?.[key];
  return typeof v === "string" && v.trim() ? v : fallback;
}

function pctText(v: number | null | undefined, digits = 1): string {
  return v === null || v === undefined || Number.isNaN(Number(v))
    ? "—"
    : `${fmtNum(v, digits)}%`;
}

/**
 * Broker-API Intraday Breadth (intraday_v1.0): near-high vs near-low share from live Upstox
 * market quotes sampled every 5 minutes. Every number shown here is a stored aggregate row —
 * nothing is recomputed in the browser and nothing is fabricated when data is missing.
 */
export function IntradayBreadthSection({
  intraday,
  fresh,
  todayIst,
}: {
  intraday: IntradayBreadthPayload;
  fresh: FreshnessRow | null;
  todayIst: string;
}) {
  const details = asRecord(fresh?.details_json);
  const status = fresh?.status ?? "Unavailable";
  const statusKey = status.trim().toLowerCase();
  const note = typeof details?.note === "string" ? details.note : null;
  const tokenConfigured = details?.token_configured;
  const formula = detailStr(details, "formula_version", "intraday_v1.0");
  const universeLabel = detailStr(
    details,
    "universe_label",
    "NSE mainboard cash (EQ + BE + BZ, excl. ETFs/REITs)",
  );
  const rangeDefinition = detailStr(
    details,
    "range_definition",
    "range_pos = (LTP - day_low) / (day_high - day_low), clamped 0..1",
  );
  const highMin = detailNum(details, "near_high_min_range_pos", 0.8);
  const lowMax = detailNum(details, "near_low_max_range_pos", 0.2);
  const minCovered = detailNum(details, "min_covered_pct", 80);
  const minRanged = detailNum(details, "min_ranged_stocks", 100);
  const interval = detailNum(details, "sample_interval_minutes", 5);

  const latest = intraday.latest;
  const rows = intraday.rows;
  const isUpdateFailed = statusKey === "update failed";
  const isUnavailable = statusKey === "unavailable";
  const isIssue = isUpdateFailed || isUnavailable;

  const headerRight = (
    <>
      <FreshnessBadge status={status} />
      {fresh?.last_success_at && (
        <span className="text-[10.5px] text-subtle">
          Last success {fmtIstStamp(fresh.last_success_at)}
        </span>
      )}
    </>
  );

  /* ---------------------------------------------------------------- table missing ---------- */
  if (!intraday.available) {
    return (
      <Panel>
        <PanelHeader
          eyebrow="Intraday · Upstox Market Quote v3"
          title="Intraday breadth — near high vs near low"
          subtitle="Optional broker-API feed: one aggregate sample every 5 minutes from 09:15 to 15:30 IST on NSE trading days."
          right={headerRight}
        />
        <div className="px-5 py-4">
          <Callout tone="warn" title="Intraday table has not been created yet">
            The additive{" "}
            <code className={CODE}>intraday_breadth_snapshots</code> table is missing from this
            database. From{" "}
            <code className={CODE}>engine/</code> run{" "}
            <code className={CODE}>.venv/bin/alphadesk init-db</code> (additive — existing tables
            and data are untouched), then reload.
          </Callout>
        </div>
      </Panel>
    );
  }

  /* ---------------------------------------------------------------- no samples yet ---------- */
  if (rows.length === 0 || !latest || !intraday.tradeDate) {
    const noToken = tokenConfigured === false;
    return (
      <Panel>
        <PanelHeader
          eyebrow="Intraday · Upstox Market Quote v3 · intraday_v1.0"
          title="Intraday breadth — near high vs near low"
          subtitle="Optional broker-API feed: one aggregate sample every 5 minutes from 09:15 to 15:30 IST on NSE trading days."
          right={headerRight}
        />
        <div className="space-y-3 px-5 py-4">
          {isUpdateFailed ? (
            <Callout tone="danger" title="Last intraday run failed">
              {note ??
                "The broker quote fetch or validation failed, so no sample was stored. The job retries on the next scheduled slot."}{" "}
              Check <span className="font-medium text-ink">Data Health</span> for the run history.
            </Callout>
          ) : noToken || (isUnavailable && note) ? (
            <Callout tone="warn" title={noToken ? "Broker token not configured" : "Intraday feed unavailable"}>
              {note ??
                "UPSTOX_ANALYTICS_TOKEN is not configured — broker-API intraday breadth is unavailable."}{" "}
              Add <code className={CODE}>UPSTOX_ANALYTICS_TOKEN</code> to{" "}
              <code className={CODE}>.env</code> (the same Upstox personal Analytics Token is used
              for the optional FII/DII flow segment), then run the job during market hours.
            </Callout>
          ) : (
            <Callout tone="info" title="No intraday samples stored yet" icon={<Activity className="h-4 w-4" />}>
              The scheduled job wakes the instabox box every 5 minutes from 09:15 to 15:30 IST on
              NSE trading days, so the first sample appears after the first scheduled slot. You can
              also run it from <code className={CODE}>engine/</code>:{" "}
              <code className={CODE}>.venv/bin/alphadesk intraday-breadth</code> on a trading day
              between 09:15 and 15:30 IST.{" "}
              <code className={CODE}>--dry-run</code> tests the token and quote coverage without
              writing anything.
            </Callout>
          )}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-line bg-surface-2 px-4 py-3.5">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
                <Clock className="h-3.5 w-3.5" aria-hidden />
                Collection schedule
              </div>
              <ul className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-muted">
                <li>
                  Every {interval} minutes on NSE trading days, 09:15–15:30 IST (the last run up to
                  15:34:59 maps to the 15:30 slot). Non-trading days and times outside the session
                  are skipped without touching the database.
                </li>
                <li>
                  <span className="font-medium text-ink">Warm-up:</span> samples are not stored
                  until at least {fmtNum(minRanged, 0)} stocks have a non-zero day range.
                </li>
                <li>
                  <span className="font-medium text-ink">Coverage guard:</span> a sample needs at
                  least {fmtNum(minCovered, 0)}% of the universe quoting, otherwise it is rejected
                  and freshness becomes Update Failed.
                </li>
                <li>
                  <span className="font-medium text-ink">Final snapshot:</span>{" "}
                  <code className={CODE}>alphadesk intraday-breadth --force</code> after the close
                  stores the closing quotes in the 15:30 slot of the same trading day.
                </li>
              </ul>
            </div>
            <div className="rounded-xl border border-line bg-surface-2 px-4 py-3.5">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                Schedule &amp; manual run
              </div>
              <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
                <span className="font-medium text-ink">Scheduled:</span> the Cloudflare Worker wakes
                the instabox box every 5 minutes from 09:15 to 15:30 IST on weekdays; the job itself
                skips NSE holidays and off-hours without touching the database. Check{" "}
                <span className="font-medium text-ink">Data Health</span> or the box log if a slot
                is missing.
              </p>
              <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
                Manual run / dry run from the repo or the box:
              </p>
              <pre className="mt-1.5 overflow-x-auto rounded-lg border border-line bg-surface px-3 py-2 text-[10.5px] leading-relaxed text-ink">
{`cd engine
.venv/bin/alphadesk intraday-breadth --dry-run
.venv/bin/alphadesk intraday-breadth`}
              </pre>
            </div>
          </div>

          <p className="text-[10.5px] leading-relaxed text-subtle">
            Universe: {universeLabel}. Source: Upstox Market Quote v3 via a personal Analytics
            Token. Only aggregate counters are stored — one row per {interval}-minute slot, never
            per-stock ticks — so a full year is a few MB on the 1 GB Neon free tier.
          </p>
        </div>
      </Panel>
    );
  }

  /* ---------------------------------------------------------------- samples present --------- */
  const chartData: IntradayChartPoint[] = rows.map((r) => ({
    time: r.time_ist,
    nearHighPct: r.pct_near_high,
    nearLowPct: r.pct_near_low,
    advancingPct: r.pct_advancing,
    nearHigh: r.near_high,
    nearLow: r.near_low,
    advances: r.advances,
    declines: r.declines,
    ranged: r.ranged_stocks,
  }));
  const recent = [...rows].reverse().slice(0, 12);
  const coveragePct =
    latest.total_stocks > 0 ? (latest.covered_stocks / latest.total_stocks) * 100 : null;
  const isEarlierSession = Boolean(intraday.tradeDate && intraday.tradeDate !== todayIst);

  return (
    <Panel>
      <PanelHeader
        eyebrow="Intraday · Upstox Market Quote v3 · intraday_v1.0"
        title="Intraday breadth — near high vs near low"
        subtitle={
          <>
            One aggregate sample every {interval} minutes from 09:15 to 15:30 IST across the NSE
            mainboard cash universe. Near high = last price in the top{" "}
            {fmtNum((1 - highMin) * 100, 0)}% of the day&apos;s range; near low = bottom{" "}
            {fmtNum(lowMax * 100, 0)}%. Latest session{" "}
            <span className="font-medium text-ink">{fmtDateIN(intraday.tradeDate)}</span>.
          </>
        }
        right={headerRight}
      />

      <div className="space-y-4 px-5 py-4">
        {isIssue && (
          <Callout
            tone={isUpdateFailed ? "danger" : "warn"}
            title={isUpdateFailed ? "Latest intraday run failed — showing last successful sample" : "Intraday feed needs attention"}
          >
            {note ??
              "The latest scheduled intraday run did not complete cleanly. Values shown are from the last successful sample."}
            {fresh?.last_success_at ? ` Last success ${fmtIstStamp(fresh.last_success_at)}.` : ""}
          </Callout>
        )}

        {isEarlierSession && (
          <Callout tone="neutral" title="Showing the latest stored session, not today">
            Latest stored session is {fmtDateIN(intraday.tradeDate)}; today is{" "}
            {fmtDateIN(todayIst)}. Intraday samples are only collected on NSE trading days between
            09:15 and 15:30 IST (holidays and off-hours are skipped).
          </Callout>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
          <Badge tone="brand" dot>
            {latest.time_ist} IST slot
          </Badge>
          <span>
            <span className="font-medium text-ink">
              {fmtNum(latest.covered_stocks, 0)} / {fmtNum(latest.total_stocks, 0)}
            </span>{" "}
            covered{coveragePct !== null ? ` (${fmtNum(coveragePct, 1)}%)` : ""}
          </span>
          <span>
            <span className="font-medium text-ink">{fmtNum(latest.ranged_stocks, 0)}</span> ranged ·{" "}
            <span className="font-medium text-ink">{fmtNum(latest.no_range_stocks, 0)}</span> flat /
            no range
          </span>
          {latest.quote_time_ist && <span>Broker quotes as of {latest.quote_time_ist} IST</span>}
          <span>{rows.length} sample{rows.length === 1 ? "" : "s"} stored for the session</span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          <StatTile
            label="Near day high"
            value={pctText(latest.pct_near_high)}
            tone="pos"
            sub={`${fmtNum(latest.near_high, 0)} of ${fmtNum(latest.ranged_stocks, 0)} ranged stocks`}
            hint="Share of stocks with a non-zero day range whose last price sits in the top 20% of the day's range."
          />
          <StatTile
            label="Near day low"
            value={pctText(latest.pct_near_low)}
            tone="neg"
            sub={`${fmtNum(latest.near_low, 0)} of ${fmtNum(latest.ranged_stocks, 0)} ranged stocks`}
            hint="Share of stocks with a non-zero day range whose last price sits in the bottom 20% of the day's range."
          />
          <StatTile
            label="Advancing"
            value={pctText(latest.pct_advancing)}
            tone="info"
            sub={`${fmtNum(latest.advances, 0)} up · ${fmtNum(latest.declines, 0)} down · ${fmtNum(latest.unchanged, 0)} flat`}
            hint="Share of covered stocks trading above their previous close (latest price vs previous close)."
          />
          <StatTile
            label="Avg range position"
            value={latest.avg_range_pos === null ? "—" : fmtNum(latest.avg_range_pos, 2)}
            sub={
              latest.avg_change_pct === null
                ? "0 = day low · 1 = day high"
                : `0 = low · 1 = high · avg change ${fmtPct(latest.avg_change_pct, 2, true)}`
            }
            hint="Average (last price − day low) / (day high − day low) across ranged stocks, 0 to 1."
          />
          <StatTile
            label="Samples in session"
            value={fmtNum(rows.length, 0)}
            sub={`Mid-range ${fmtNum(latest.mid_range, 0)} stocks at latest slot`}
            hint={`Aggregate rows stored for ${intraday.tradeDate}. One row per ${interval}-minute slot.`}
          />
        </div>

        <div className="rounded-xl border border-line bg-surface-2 p-3">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-0.5 rounded-full bg-pos" aria-hidden />
                Near high (% of ranged)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-0.5 rounded-full bg-neg" aria-hidden />
                Near low (% of ranged)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-0 w-3 border-t-2 border-dashed border-info"
                  aria-hidden
                />
                Advancing (% of covered)
              </span>
            </div>
            <span className="text-[10.5px] text-subtle">
              IST slots 09:15 → 15:30 · y-axis 0–100%
            </span>
          </div>
          <IntradayBreadthChart
            data={chartData}
            dateLabel={fmtDateIN(intraday.tradeDate)}
            height={270}
          />
        </div>

        <div>
          <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[12px] font-semibold tracking-tight text-ink">
              Recent samples (newest first)
            </h3>
            <span className="text-[10.5px] text-subtle">
              Formula <code className={CODE}>{formula}</code> · showing{" "}
              {Math.min(recent.length, rows.length)} of {rows.length}
            </span>
          </div>
          <div className="thin-scroll overflow-x-auto rounded-xl border border-line">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line bg-surface-2">
                  <th className={TH}>Slot (IST)</th>
                  <th className={cn(TH, "text-right")}>Near high</th>
                  <th className={cn(TH, "text-right")}>Near low</th>
                  <th className={cn(TH, "text-right")}>Advancing</th>
                  <th className={cn(TH, "text-right")}>Adv / Dec</th>
                  <th className={cn(TH, "text-right")}>Avg range pos</th>
                  <th className={cn(TH, "text-right")}>Covered</th>
                  <th className={cn(TH, "text-right")}>Ranged</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((r) => (
                  <tr key={r.snapshot_id} className="border-b border-line/70 last:border-0">
                    <td className={cn(TD, "font-medium")}>{r.time_ist}</td>
                    <td className="px-3 py-2 text-right text-[12px] tabular-nums text-pos">
                      {pctText(r.pct_near_high)}
                      <span className="ml-1 text-[10px] text-subtle">({fmtNum(r.near_high, 0)})</span>
                    </td>
                    <td className="px-3 py-2 text-right text-[12px] tabular-nums text-neg">
                      {pctText(r.pct_near_low)}
                      <span className="ml-1 text-[10px] text-subtle">({fmtNum(r.near_low, 0)})</span>
                    </td>
                    <td className="px-3 py-2 text-right text-[12px] tabular-nums text-info">
                      {pctText(r.pct_advancing)}
                    </td>
                    <td className={cn(TD, "text-right")}>
                      {fmtNum(r.advances, 0)} / {fmtNum(r.declines, 0)}
                    </td>
                    <td className={cn(TD, "text-right")}>
                      {r.avg_range_pos === null ? "—" : fmtNum(r.avg_range_pos, 2)}
                    </td>
                    <td className={cn(TD, "text-right")}>
                      {fmtNum(r.covered_stocks, 0)} / {fmtNum(r.total_stocks, 0)}
                    </td>
                    <td className={cn(TD, "text-right")}>{fmtNum(r.ranged_stocks, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <ul className="space-y-1.5 border-t border-line pt-3 text-[10.5px] leading-relaxed text-subtle">
          <li>
            <span className="font-medium text-muted">Universe:</span> {universeLabel} —{" "}
            {fmtNum(latest.total_stocks, 0)} stocks in the latest sample. Covered = stocks with a
            positive last price and previous close.
          </li>
          <li>
            <span className="font-medium text-muted">Definitions:</span>{" "}
            <code className={CODE}>{rangeDefinition}</code>; near high ≥{" "}
            {highMin.toFixed(2)}, near low ≤ {lowMax.toFixed(2)}, otherwise mid-range. Flat /
            no-range stocks still count in advances and declines but are excluded from range
            measures; zero denominators show “—” rather than 0.
          </li>
          <li>
            <span className="font-medium text-muted">Honest limits:</span> this is a REST snapshot
            of broker quotes (five batched requests for ~2,660 keys), not a tick WebSocket — it is
            a 5-minute picture of where stocks sit inside their day range, not a real-time tape.
            Upstox quotes can differ slightly from exchange closes, and the series exists only for
            slots where the scheduled job actually ran. Source: Upstox Market Quote v3 (Sourced) ·
            aggregate math (Calculated).
          </li>
        </ul>
      </div>
    </Panel>
  );
}
