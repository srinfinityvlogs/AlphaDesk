"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Check, Minus, X } from "lucide-react";
import type { BreadthRow, FreshnessRow, IntradayBreadthPayload } from "@/lib/queries";
import {
  STAGE_COLORS,
  STAGE_DEFINITIONS,
  breadthLabelTone,
  regimeLabelTone,
} from "@/lib/ui";
import { cn, fmtDateIN, fmtIstStamp, fmtNum, fmtPct, fmtSignedInt } from "@/lib/format";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { BreadthGauge } from "@/components/charts/BreadthGauge";
import { BreadthHeatmap } from "@/components/charts/BreadthHeatmap";
// Recharts-heavy sections load as separate chunks, out of First Load JS.
const ChartPlaceholder = ({ height }: { height: number }) => (
  <div style={{ height }} className="w-full animate-pulse rounded-xl bg-surface-muted/60" aria-hidden />
);
const BreadthLineChart = dynamic(
  () => import("@/components/charts/BreadthLineChart").then((m) => m.BreadthLineChart),
  { loading: () => <ChartPlaceholder height={300} /> },
);
const NetHighsChart = dynamic(
  () => import("@/components/charts/NetHighsChart").then((m) => m.NetHighsChart),
  { loading: () => <ChartPlaceholder height={250} /> },
);
const IntradayBreadthSection = dynamic(
  () => import("@/components/breadth/IntradayBreadthSection").then((m) => m.IntradayBreadthSection),
  { loading: () => <ChartPlaceholder height={320} /> },
);

/**
 * Slim history tuple per session (full rows are ~1.2 kB each in the RSC payload):
 * [trade_date, pct20, pct50, pct200, n20, n50, n200, nh_52w, nl_52w]
 */
export type BreadthHistoryPoint = [
  string,
  number | null,
  number | null,
  number | null,
  number,
  number,
  number,
  number,
  number,
];

export interface BreadthLogRow {
  trade_date: string;
  advances: number;
  declines: number;
  ad_ratio: number | null;
  pct_above_20dma: number | null;
  pct_above_50dma: number | null;
  pct_above_200dma: number | null;
  nh_52w: number;
  nl_52w: number;
  breadth_label: string;
  regime_score: number | null;
  regime_label: string | null;
}

type RangeKey = "1M" | "3M" | "6M" | "1Y";

const RANGE_SESSIONS: Record<RangeKey, number> = {
  "1M": 21,
  "3M": 63,
  "6M": 126,
  "1Y": 252,
};

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

function DmaRow({
  label,
  pct,
  above,
  eligible,
}: {
  label: string;
  pct: number | null;
  above: number;
  eligible: number;
}) {
  const barTone = pct === null ? "bg-line" : pct >= 60 ? "bg-pos" : pct < 40 ? "bg-neg" : "bg-warn";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted">{label}</span>
        <span className="tabular-nums font-semibold text-ink">
          {pct === null ? "—" : `${fmtNum(pct, 1)}%`}
          <span className="ml-1.5 text-[10px] font-normal text-subtle">
            {eligible > 0 ? `${fmtNum(above, 0)} / ${fmtNum(eligible, 0)} eligible` : "warm-up"}
          </span>
        </span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
        <div
          className={cn("h-full rounded-full", barTone)}
          style={{ width: `${pct === null ? 0 : Math.min(100, Math.max(0, pct))}%` }}
        />
      </div>
    </div>
  );
}

function CheckRow({
  checkKey,
  label,
  passed,
  available,
  value,
}: {
  checkKey: string;
  label: string;
  passed: boolean;
  available: boolean;
  value?: number | string | null;
}) {
  return (
    <li className="flex items-start gap-2.5 py-2">
      <span
        className={cn(
          "mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full",
          !available
            ? "bg-surface-muted text-subtle"
            : passed
              ? "bg-pos-soft text-pos"
              : "bg-neg-soft text-neg",
        )}
        aria-hidden
      >
        {!available ? (
          <Minus className="h-3 w-3" />
        ) : passed ? (
          <Check className="h-3 w-3" />
        ) : (
          <X className="h-3 w-3" />
        )}
      </span>
      <span className="min-w-0 flex-1 text-[12px] leading-snug text-ink">{label}</span>
      <span
        className={cn(
          "shrink-0 text-[11px] tabular-nums",
          !available ? "text-subtle" : passed ? "text-pos" : "text-neg",
        )}
      >
        {!available
          ? "n/a warm-up"
          : value !== undefined && value !== null
            ? typeof value === "number"
              ? checkKey === "leaders_above_50dma" || checkKey === "universe_above_50dma"
                ? `${fmtNum(value, 1)}%`
                : Number.isInteger(value)
                  ? fmtNum(value, 0)
                  : fmtNum(value, 1)
              : String(value)
            : passed
              ? "Pass"
              : "Fail"}
      </span>
    </li>
  );
}

export function BreadthView({
  latest,
  history,
  log,
  breadthStatus,
  lastSuccessAt,
  intraday,
  intradayFreshness,
  todayIst,
}: {
  latest: BreadthRow;
  history: BreadthHistoryPoint[];
  log: BreadthLogRow[];
  breadthStatus: string | null;
  lastSuccessAt: string | null;
  intraday: IntradayBreadthPayload;
  intradayFreshness: FreshnessRow | null;
  todayIst: string;
}) {
  const [range, setRange] = useState<RangeKey>("6M");
  const [showTable, setShowTable] = useState(false);

  const series = history.slice(-RANGE_SESSIONS[range]).map((r) => ({
    date: r[0],
    p20: r[1],
    p50: r[2],
    p200: r[3],
    n20: r[4],
    n50: r[5],
    n200: r[6],
  }));

  const first20 = history.find((r) => r[1] !== null)?.[0] ?? null;
  const first50 = history.find((r) => r[2] !== null)?.[0] ?? null;
  const first200 = history.find((r) => r[3] !== null)?.[0] ?? null;

  // 52-week highs/lows need a full 252-session window (valid starting at the 252nd session row).
  const valid52 = history.length >= 252 ? history.slice(251) : [];
  const net52 = valid52.map((r) => ({ date: r[0], nh: r[7], nl: r[8] }));

  const regime = latest.regime_json;
  const trendChecks = regime?.trend_checks ?? [];
  const breadthChecks = regime?.breadth_checks ?? [];
  const unavailableChecks = [...trendChecks, ...breadthChecks].filter((c) => !c.available).length;

  const tiers = latest.cap_breakdown_json?.tiers ?? [];
  const capSource = latest.cap_breakdown_json?.cap_source ?? "NSE_INDEX_PROXY";
  const sectorRows = latest.sector_breadth_json ?? [];

  const stageCounts: Record<string, number> = {
    stage_breakout: latest.stage_breakout,
    stage_uptrend: latest.stage_uptrend,
    stage_pullback: latest.stage_pullback,
    stage_sideways: latest.stage_sideways,
    stage_downtrend: latest.stage_downtrend,
  };
  const stageTotal = STAGE_DEFINITIONS.reduce((sum, d) => sum + (stageCounts[d.key] ?? 0), 0);

  const sharpMoves = [
    {
      label: "Day move ≥ ±4.5%",
      up: latest.up_4p5_pct,
      down: latest.down_4p5_pct,
      hint: "Single-session adjusted return beyond ±4.5%",
    },
    {
      label: "5-day move ≥ ±20%",
      up: latest.up_20pct_5d,
      down: latest.down_20pct_5d,
      hint: "Adjusted return over the last 5 sessions beyond ±20%",
    },
    {
      label: "10-day move ≥ ±20%",
      up: latest.up_20pct_10d,
      down: latest.down_20pct_10d,
      hint: "Adjusted return over the last 10 sessions beyond ±20%",
    },
  ];

  const newHighRows = [
    { label: "1 month", nh: latest.nh_1m, nl: latest.nl_1m },
    { label: "3 months", nh: latest.nh_3m, nl: latest.nl_3m },
    { label: "6 months", nh: latest.nh_6m, nl: latest.nl_6m },
    { label: "52 weeks", nh: latest.nh_52w, nl: latest.nl_52w },
  ];


  return (
    <div className="space-y-5">
      {/* Gauge + participation */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <Panel className="flex flex-col">
          <PanelHeader
            eyebrow="Equal-weight · NSE mainboard"
            title="Breadth regime"
            subtitle={
              <>
                Latest session <span className="font-medium text-ink">{fmtDateIN(latest.trade_date)}</span>
              </>
            }
            right={<FreshnessBadge status={breadthStatus} />}
          />
          <div className="flex flex-1 flex-col items-center justify-center px-5 py-6">
            <BreadthGauge pct={latest.pct_above_50dma} />
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <Badge tone={breadthLabelTone(latest.breadth_label)} dot>
                {latest.breadth_label} breadth
              </Badge>
              <span className="text-[11px] text-subtle">
                Weak &lt; 40% · Mixed 40–60% · Strong ≥ 60%
              </span>
            </div>
            <p className="mt-3 max-w-xs text-center text-[11px] leading-relaxed text-muted">
              {fmtNum(latest.above_50dma, 0)} of {fmtNum(latest.n_elig_50dma, 0)} mainboard stocks
              with a full 50-day history closed above their 50 DMA.
            </p>
          </div>
        </Panel>

        <Panel className="flex flex-col">
          <PanelHeader
            eyebrow="Calculated · breadth_v1.0"
            title="Participation at a glance"
            subtitle="Advances and declines use split/bonus-adjusted 1-day returns on the active NSE mainboard universe (EQ, BE, BZ; ETFs and REITs excluded)."
            right={
              lastSuccessAt ? (
                <span className="text-[10.5px] text-subtle">Computed {fmtIstStamp(lastSuccessAt)}</span>
              ) : undefined
            }
          />
          <div className="flex flex-1 flex-col gap-4 px-5 py-4">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="card-muted px-3.5 py-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Advances
                </div>
                <div className="mt-1 text-[21px] font-semibold leading-none tabular-nums text-pos">
                  {fmtNum(latest.advances, 0)}
                </div>
              </div>
              <div className="card-muted px-3.5 py-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Declines
                </div>
                <div className="mt-1 text-[21px] font-semibold leading-none tabular-nums text-neg">
                  {fmtNum(latest.declines, 0)}
                </div>
              </div>
              <div className="card-muted px-3.5 py-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Unchanged
                </div>
                <div className="mt-1 text-[21px] font-semibold leading-none tabular-nums text-ink">
                  {fmtNum(latest.unchanged, 0)}
                </div>
              </div>
              <div
                className="card-muted px-3.5 py-3"
                title="Advances ÷ declines. Shown as a dash when no stock declined."
              >
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  A / D ratio
                </div>
                <div
                  className={cn(
                    "mt-1 text-[21px] font-semibold leading-none tabular-nums",
                    latest.ad_ratio === null
                      ? "text-subtle"
                      : latest.ad_ratio >= 1
                        ? "text-pos"
                        : "text-neg",
                  )}
                >
                  {latest.ad_ratio === null ? "—" : `${fmtNum(latest.ad_ratio, 2)}×`}
                </div>
              </div>
            </div>

            <div className="space-y-3.5 rounded-xl border border-line bg-surface-2 px-4 py-4">
              <DmaRow
                label="Above 20-day average"
                pct={latest.pct_above_20dma}
                above={latest.above_20dma}
                eligible={latest.n_elig_20dma}
              />
              <DmaRow
                label="Above 50-day average"
                pct={latest.pct_above_50dma}
                above={latest.above_50dma}
                eligible={latest.n_elig_50dma}
              />
              <DmaRow
                label="Above 200-day average"
                pct={latest.pct_above_200dma}
                above={latest.above_200dma}
                eligible={latest.n_elig_200dma}
              />
              <p className="text-[10.5px] leading-relaxed text-subtle">
                Eligible counts only include stocks with the full moving-average window (20, 50 or
                200 sessions of adjusted close). Percentages are shown as “—” rather than zero when
                no stock is eligible.
              </p>
            </div>
          </div>
        </Panel>
      </div>

      {/* Optional broker-API intraday breadth (intraday_v1.0) */}
      <IntradayBreadthSection
        intraday={intraday}
        fresh={intradayFreshness}
        todayIst={todayIst}
      />

      {/* Participation trend */}
      <Panel>
        <PanelHeader
          eyebrow="Calculated · trend"
          title="Participation trend"
          subtitle="Share of eligible stocks closing above their 20, 50 and 200-day averages. Dashed guides mark the 40% weak and 60% strong lines."
          right={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center rounded-full border border-line bg-surface-2 p-0.5" role="group" aria-label="Chart range">
                {(Object.keys(RANGE_SESSIONS) as RangeKey[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={range === k}
                    onClick={() => setRange(k)}
                    className={cn(
                      "focus-ring rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors",
                      range === k
                        ? "bg-ink text-bg"
                        : "text-muted hover:text-ink",
                    )}
                  >
                    {k}
                  </button>
                ))}
              </div>
              <button
                type="button"
                aria-pressed={showTable}
                onClick={() => setShowTable((v) => !v)}
                className={cn(
                  "focus-ring rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                  showTable
                    ? "border-line-strong bg-surface-muted text-ink"
                    : "border-line text-muted hover:text-ink",
                )}
              >
                {showTable ? "Hide table" : "Show table"}
              </button>
            </div>
          }
        />
        <div className="px-5 py-4">
          <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-[3px] w-4 rounded-full bg-[var(--info)]" aria-hidden />
              Above 20 DMA
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-[3px] w-4 rounded-full bg-[var(--brand)]" aria-hidden />
              Above 50 DMA
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-[3px] w-4 rounded-full bg-[var(--plum)]" aria-hidden />
              Above 200 DMA
            </span>
            <span className="ml-auto text-[10.5px] text-subtle">
              {series.length} sessions · ends {fmtDateIN(latest.trade_date)}
            </span>
          </div>
          <BreadthLineChart data={series} />
          {showTable && (
            <div className="thin-scroll mt-4 max-h-[340px] overflow-auto rounded-xl border border-line">
              <table className="w-full border-collapse text-sm">
                <thead className="sticky top-0 z-10 bg-surface-2">
                  <tr className="border-b border-line">
                    <th className={TH}>Session</th>
                    <th className={TH}>Above 20 DMA</th>
                    <th className={TH}>Above 50 DMA</th>
                    <th className={TH}>Above 200 DMA</th>
                  </tr>
                </thead>
                <tbody>
                  {[...series].reverse().map((s) => (
                    <tr key={s.date} className="border-b border-line/70 last:border-0">
                      <td className={TD}>{fmtDateIN(s.date)}</td>
                      <td className={TD}>
                        {s.p20 === null ? "n/a" : `${fmtNum(s.p20, 1)}%`}
                        <span className="ml-1 text-[10px] text-subtle">n={fmtNum(s.n20, 0)}</span>
                      </td>
                      <td className={TD}>
                        {s.p50 === null ? "n/a" : `${fmtNum(s.p50, 1)}%`}
                        <span className="ml-1 text-[10px] text-subtle">n={fmtNum(s.n50, 0)}</span>
                      </td>
                      <td className={TD}>
                        {s.p200 === null ? "n/a" : `${fmtNum(s.p200, 1)}%`}
                        <span className="ml-1 text-[10px] text-subtle">n={fmtNum(s.n200, 0)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-[10.5px] leading-relaxed text-subtle">
            Warm-up: 20 DMA becomes available on {first20 ? fmtDateIN(first20) : "—"}, 50 DMA on{" "}
            {first50 ? fmtDateIN(first50) : "—"} and 200 DMA on {first200 ? fmtDateIN(first200) : "—"}.
            Lines are left blank rather than zero before those sessions.
          </p>
        </div>
      </Panel>

      {/* Sharp moves + new highs/lows */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel>
          <PanelHeader
            eyebrow="Calculated · thrust"
            title="Sharp moves"
            subtitle={`Number of stocks moving beyond the thresholds on ${fmtDateIN(latest.trade_date)}.`}
            right={<FreshnessBadge status={breadthStatus} />}
          />
          <div className="overflow-x-auto px-5 py-2">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Threshold</th>
                  <th className={cn(TH, "text-right")}>Up</th>
                  <th className={cn(TH, "text-right")}>Down</th>
                  <th className={cn(TH, "text-right")}>Spread</th>
                </tr>
              </thead>
              <tbody>
                {sharpMoves.map((m) => {
                  const spread = m.up - m.down;
                  return (
                    <tr key={m.label} className="border-b border-line/70 last:border-0" title={m.hint}>
                      <td className={cn(TD, "font-medium")}>{m.label}</td>
                      <td className="px-3 py-2 text-right text-[13px] font-semibold tabular-nums text-pos">
                        {fmtNum(m.up, 0)}
                      </td>
                      <td className="px-3 py-2 text-right text-[13px] font-semibold tabular-nums text-neg">
                        {fmtNum(m.down, 0)}
                      </td>
                      <td
                        className={cn(
                          "px-3 py-2 text-right text-[13px] font-semibold tabular-nums",
                          spread > 0 ? "text-pos" : spread < 0 ? "text-neg" : "text-ink",
                        )}
                      >
                        {fmtSignedInt(spread)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-5 pb-4 pt-1">
            <p className="text-[10.5px] leading-relaxed text-subtle">
              Thresholds use split/bonus-adjusted returns. 5-day and 10-day rows need that much
              history; the full loaded window covers them.
            </p>
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            eyebrow="Calculated · extremes"
            title="New highs & lows"
            subtitle="Inclusive count of stocks at a new high or low on the latest session (a stock can be counted in both if it traded at both extremes)."
            right={<FreshnessBadge status={breadthStatus} />}
          />
          <div className="overflow-x-auto px-5 py-2">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Window</th>
                  <th className={cn(TH, "text-right")}>New highs</th>
                  <th className={cn(TH, "text-right")}>New lows</th>
                  <th className={cn(TH, "text-right")}>Net</th>
                </tr>
              </thead>
              <tbody>
                {newHighRows.map((r) => {
                  const net = r.nh - r.nl;
                  return (
                    <tr key={r.label} className="border-b border-line/70 last:border-0">
                      <td className={cn(TD, "font-medium")}>{r.label}</td>
                      <td className="px-3 py-2 text-right text-[13px] font-semibold tabular-nums text-pos">
                        {fmtNum(r.nh, 0)}
                      </td>
                      <td className="px-3 py-2 text-right text-[13px] font-semibold tabular-nums text-neg">
                        {fmtNum(r.nl, 0)}
                      </td>
                      <td
                        className={cn(
                          "px-3 py-2 text-right text-[13px] font-semibold tabular-nums",
                          net > 0 ? "text-pos" : net < 0 ? "text-neg" : "text-ink",
                        )}
                      >
                        {fmtSignedInt(net)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-5 pb-4 pt-1">
            <p className="text-[10.5px] leading-relaxed text-subtle">
              {valid52.length > 0
                ? `52-week highs/lows are valid from ${fmtDateIN(valid52[0][0])} (${valid52.length} sessions so far) because the 252-session window must be full.`
                : `Only ${history.length} sessions are loaded; 52-week extremes need 252 sessions of history and will read zero until then.`}
            </p>
          </div>
        </Panel>
      </div>

      {/* Net new 52W highs chart */}
      <Panel>
        <PanelHeader
          eyebrow="Calculated · 52-week extremes"
          title="Net new 52-week highs vs lows"
          subtitle={
            valid52.length > 1
              ? `Daily new 52-week highs (green) against new 52-week lows (red), with the net line. ${valid52.length} valid sessions from ${fmtDateIN(valid52[0][0])}.`
              : "Not enough sessions yet for a 52-week window chart."
          }
          right={<FreshnessBadge status={breadthStatus} />}
        />
        <div className="px-5 py-4">
          {valid52.length >= 2 ? (
            <NetHighsChart data={net52} />
          ) : (
            <div className="flex h-[200px] items-center justify-center rounded-xl border border-dashed border-line px-4 text-center text-xs text-subtle">
              52-week highs and lows need 252 sessions of prior history. Currently loaded:{" "}
              {history.length} sessions.
            </div>
          )}
        </div>
      </Panel>

      {/* 5-stage structure + regime checklist */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel>
          <PanelHeader
            eyebrow="Calculated · ind_v1.1"
            title="5-stage trend structure"
            subtitle="Each stock with a full 200-day history is classified deterministically into one trend stage from its adjusted close, 20/50/200 DMA and 52-week high."
            right={<FreshnessBadge status={breadthStatus} />}
          />
          <div className="px-5 py-4">
            {stageTotal === 0 ? (
              <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-xs text-subtle">
                No stock has a valid 200-day history yet; stage classification starts once 200
                sessions are loaded.
              </p>
            ) : (
              <>
                <div
                  className="flex h-4 w-full overflow-hidden rounded-full bg-surface-muted"
                  role="img"
                  aria-label="Distribution of stocks across the five trend stages"
                >
                  {STAGE_DEFINITIONS.map((d) => {
                    const count = stageCounts[d.key] ?? 0;
                    if (count <= 0) return null;
                    return (
                      <div
                        key={d.key}
                        title={`${d.name}: ${fmtNum(count, 0)} stocks (${fmtNum((count / stageTotal) * 100, 1)}%)`}
                        style={{
                          width: `${(count / stageTotal) * 100}%`,
                          backgroundColor: STAGE_COLORS[d.name],
                        }}
                      />
                    );
                  })}
                </div>
                <ul className="mt-4 space-y-3">
                  {STAGE_DEFINITIONS.map((d) => {
                    const count = stageCounts[d.key] ?? 0;
                    const pct = stageTotal > 0 ? (count / stageTotal) * 100 : 0;
                    return (
                      <li key={d.key} className="flex items-start gap-3">
                        <span
                          className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: STAGE_COLORS[d.name] }}
                          aria-hidden
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-[12.5px] font-semibold text-ink">{d.name}</span>
                            <span className="text-[12px] tabular-nums text-ink">
                              {fmtNum(count, 0)}
                              <span className="ml-1.5 text-[10.5px] text-subtle">
                                {fmtNum(pct, 1)}%
                              </span>
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${pct}%`,
                                backgroundColor: STAGE_COLORS[d.name],
                              }}
                            />
                          </div>
                          <p className="mt-1 text-[10.5px] leading-relaxed text-subtle">{d.rule}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-3 border-t border-line pt-3 text-[10.5px] text-subtle">
                  Classified universe: {fmtNum(stageTotal, 0)} stocks with valid 200 DMA (active
                  mainboard stocks; ETFs and REITs excluded).
                </p>
              </>
            )}
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            eyebrow="Calculated · regime"
            title="10-check trade regime"
            subtitle="Five trend checks and five breadth checks evaluated on end-of-day data. Unavailable checks (warm-up) are shown as n/a and count as not passed."
            right={<FreshnessBadge status={breadthStatus} />}
          />
          <div className="px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-4 py-3">
              <div className="flex items-baseline gap-2">
                <span className="text-[30px] font-semibold leading-none tabular-nums text-ink">
                  {latest.regime_score === null ? "—" : latest.regime_score}
                  <span className="text-[15px] font-medium text-subtle"> / 10</span>
                </span>
                <span className="text-[11px] text-muted">checks passed</span>
              </div>
              <div className="flex flex-col items-end gap-1">
                <Badge tone={regimeLabelTone(latest.regime_label)} dot>
                  {latest.regime_label ?? "Unavailable"}
                </Badge>
                <span className="text-[10.5px] text-subtle">
                  Trend {regime?.trend_score ?? 0}/5 · Breadth {regime?.breadth_score ?? 0}/5
                  {unavailableChecks > 0 ? ` · ${unavailableChecks} n/a warm-up` : ""}
                </span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
                  Trend checks (5)
                </div>
                <ul className="divide-y divide-line">
                  {trendChecks.map((c) => (
                    <CheckRow
                      key={c.key}
                      checkKey={c.key}
                      label={c.label}
                      passed={c.passed}
                      available={c.available}
                      value={c.value}
                    />
                  ))}
                </ul>
              </div>
              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
                  Breadth checks (5)
                </div>
                <ul className="divide-y divide-line">
                  {breadthChecks.map((c) => (
                    <CheckRow
                      key={c.key}
                      checkKey={c.key}
                      label={c.label}
                      passed={c.passed}
                      available={c.available}
                      value={c.value}
                    />
                  ))}
                </ul>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-3 text-[10.5px] text-subtle">
              <span>
                <span className="font-semibold text-pos">8–10</span> Size big (risk-on)
              </span>
              <span>
                <span className="font-semibold text-warn">5–7</span> Play small (selective)
              </span>
              <span>
                <span className="font-semibold text-neg">0–4</span> Stay in cash (defensive)
              </span>
            </div>
          </div>
        </Panel>
      </div>

      {/* Cap tiers + sector breadth */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel>
          <PanelHeader
            eyebrow="Calculated · equal weight"
            title="Cap-tier breadth"
            subtitle="Breadth split by market-cap tier. A stock is counted in its tier when eligible for that moving average."
            right={
              <Badge tone={capSource === "AMFI" ? "brand" : "warn"}>
                {capSource === "AMFI" ? "Official AMFI tiers" : "Tier proxy"}
              </Badge>
            }
          />
          <div className="px-5 py-4">
            {tiers.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-xs text-subtle">
                No tier breakdown for the latest session.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead>
                    <tr className="border-b border-line">
                      <th className={TH}>Tier</th>
                      <th className={cn(TH, "text-right")}>Stocks</th>
                      <th className={cn(TH, "text-right")}>Above 50 DMA</th>
                      <th className={cn(TH, "text-right")}>Above 200 DMA</th>
                      <th className={cn(TH, "text-right")}>Adv / Dec</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tiers.map((t) => (
                      <tr key={t.tier} className="border-b border-line/70 last:border-0">
                        <td className={cn(TD, "font-medium")}>{t.tier}</td>
                        <td className={cn(TD, "text-right")}>{fmtNum(t.count, 0)}</td>
                        <td className={cn(TD, "text-right")}>
                          {t.pct_above_50dma === null ? "—" : `${fmtNum(t.pct_above_50dma, 1)}%`}
                          <span className="ml-1 text-[10px] text-subtle">n={fmtNum(t.n_50dma, 0)}</span>
                        </td>
                        <td className={cn(TD, "text-right")}>
                          {t.pct_above_200dma === null ? "—" : `${fmtNum(t.pct_above_200dma, 1)}%`}
                          <span className="ml-1 text-[10px] text-subtle">n={fmtNum(t.n_200dma, 0)}</span>
                        </td>
                        <td className={cn(TD, "text-right")}>
                          <span className="text-pos">{fmtNum(t.advances, 0)}</span>
                          <span className="text-subtle"> / </span>
                          <span className="text-neg">{fmtNum(t.declines, 0)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-[10.5px] leading-relaxed text-subtle">
              {capSource === "AMFI"
                ? "Market-cap tiers come from the official AMFI half-yearly classification file."
                : "Tier proxy: Nifty 100 constituents = Large, Nifty Midcap 150 = Mid, Nifty Smallcap 250 = Small, all remaining mainboard stocks = Micro. Import the official AMFI half-yearly file (alphadesk import-amfi <file> --as-of YYYY-MM-DD) to replace the proxy with sourced tiers."}
            </p>
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            eyebrow="Calculated · sector groups"
            title="Sector breadth"
            subtitle="Equal-weight breadth for sector groups with at least five mainboard stocks, ranked by share above the 50-day average."
            right={<FreshnessBadge status={breadthStatus} />}
          />
          <div className="px-5 py-4">
            {sectorRows.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-xs text-subtle">
                No sector groups available yet.
              </p>
            ) : (
              <ul className="space-y-3">
                {sectorRows.map((s) => {
                  const pct50 = s.pct_above_50dma;
                  const barTone =
                    pct50 === null ? "bg-line" : pct50 >= 60 ? "bg-pos" : pct50 < 40 ? "bg-neg" : "bg-warn";
                  return (
                    <li key={s.sector}>
                      <div className="flex items-baseline justify-between gap-2 text-[12px]">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate font-medium text-ink">{s.sector}</span>
                          <span className="shrink-0 text-[10px] text-subtle">{fmtNum(s.count, 0)} stocks</span>
                        </span>
                        <span className="shrink-0 tabular-nums font-semibold text-ink">
                          {pct50 === null ? "—" : `${fmtNum(pct50, 1)}%`}
                          <span className="ml-1.5 text-[10px] font-normal text-subtle">
                            above 50 DMA
                          </span>
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                        <div
                          className={cn("h-full rounded-full", barTone)}
                          style={{ width: `${pct50 === null ? 0 : Math.min(100, Math.max(0, pct50))}%` }}
                        />
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[10.5px] text-subtle">
                        <span>
                          <span className="text-pos">{fmtNum(s.advances, 0)}</span> up ·{" "}
                          <span className="text-neg">{fmtNum(s.declines, 0)}</span> down
                        </span>
                        <span>
                          200 DMA:{" "}
                          {s.pct_above_200dma === null ? "n/a" : `${fmtNum(s.pct_above_200dma, 1)}%`}
                        </span>
                        <span
                          className={cn(
                            "tabular-nums",
                            (s.avg_ret_1d ?? 0) > 0
                              ? "text-pos"
                              : (s.avg_ret_1d ?? 0) < 0
                                ? "text-neg"
                                : "text-subtle",
                          )}
                          title="Equal-weight average 1-day adjusted return of stocks in the group"
                        >
                          Avg 1D {s.avg_ret_1d === null ? "—" : fmtPct(s.avg_ret_1d)}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="mt-4 border-t border-line pt-3 text-[10.5px] leading-relaxed text-subtle">
              Sector groups use the NSE industry classification carried in the equity master and
              index constituent files; average 1D return is equal-weighted.
            </p>
          </div>
        </Panel>
      </div>

      {/* Heatmap */}
      <Panel>
        <PanelHeader
          eyebrow="Calculated · 125 sessions"
          title="Session heatmap"
          subtitle="Share of eligible stocks above their 50 DMA for each of the last 125 sessions; the latest session is outlined."
          right={<FreshnessBadge status={breadthStatus} />}
        />
        <div className="px-5 py-4">
          <BreadthHeatmap
            rows={history.slice(-125).map((r) => ({
              trade_date: r[0],
              pct_above_50dma: r[2],
              n_elig_50dma: r[5],
            }))}
            maxCells={125}
          />
        </div>
      </Panel>

      {/* Session log */}
      <Panel>
        <PanelHeader
          eyebrow="Calculated · audit trail"
          title="Last 15 sessions"
          subtitle="The stored breadth row for each of the most recent sessions, newest first."
          right={<FreshnessBadge status={breadthStatus} />}
        />
        <div className="thin-scroll overflow-x-auto px-5 py-2">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Session</th>
                <th className={cn(TH, "text-right")}>Adv</th>
                <th className={cn(TH, "text-right")}>Dec</th>
                <th className={cn(TH, "text-right")}>A/D</th>
                <th className={cn(TH, "text-right")}>Above 20</th>
                <th className={cn(TH, "text-right")}>Above 50</th>
                <th className={cn(TH, "text-right")}>Above 200</th>
                <th className={cn(TH, "text-right")}>52W NH</th>
                <th className={cn(TH, "text-right")}>52W NL</th>
                <th className={TH}>Label</th>
                <th className={TH}>Regime</th>
              </tr>
            </thead>
            <tbody>
              {log.map((r) => (
                <tr key={r.trade_date} className="border-b border-line/70 last:border-0">
                  <td className={cn(TD, "font-medium")}>{fmtDateIN(r.trade_date)}</td>
                  <td className="px-3 py-2 text-right text-[12px] tabular-nums text-pos">
                    {fmtNum(r.advances, 0)}
                  </td>
                  <td className="px-3 py-2 text-right text-[12px] tabular-nums text-neg">
                    {fmtNum(r.declines, 0)}
                  </td>
                  <td className={cn(TD, "text-right")}>
                    {r.ad_ratio === null ? "—" : `${fmtNum(r.ad_ratio, 2)}×`}
                  </td>
                  <td className={cn(TD, "text-right")}>
                    {r.pct_above_20dma === null ? "—" : `${fmtNum(r.pct_above_20dma, 1)}%`}
                  </td>
                  <td className={cn(TD, "text-right")}>
                    {r.pct_above_50dma === null ? "—" : `${fmtNum(r.pct_above_50dma, 1)}%`}
                  </td>
                  <td className={cn(TD, "text-right")}>
                    {r.pct_above_200dma === null ? "—" : `${fmtNum(r.pct_above_200dma, 1)}%`}
                  </td>
                  <td className={cn(TD, "text-right")}>{fmtNum(r.nh_52w, 0)}</td>
                  <td className={cn(TD, "text-right")}>{fmtNum(r.nl_52w, 0)}</td>
                  <td className="px-3 py-2">
                    <Badge tone={breadthLabelTone(r.breadth_label)}>{r.breadth_label}</Badge>
                  </td>
                  <td className="px-3 py-2">
                    <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted">
                      <span className="tabular-nums font-medium text-ink">
                        {r.regime_score === null ? "—" : `${r.regime_score}/10`}
                      </span>
                      <Badge tone={regimeLabelTone(r.regime_label)}>
                        {r.regime_label ?? "—"}
                      </Badge>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Honest warm-up notes */}
      <Panel className="p-5">
        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
          Reading this page honestly
        </div>
        <ul className="mt-2.5 space-y-1.5 text-[11.5px] leading-relaxed text-muted">
          <li>
            <span className="font-medium text-ink">History loaded:</span> {history.length} sessions (
            {fmtDateIN(history[0][0])} → {fmtDateIN(latest.trade_date)}). Formula version{" "}
            <code className="rounded bg-surface-muted px-1 py-0.5 text-[10.5px] text-ink">
              {latest.formula_version}
            </code>
            .
          </li>
          <li>
            <span className="font-medium text-ink">Moving-average warm-up:</span> percentages above
            20/50/200 DMA are blank until that many sessions of adjusted close exist (20 DMA from{" "}
            {first20 ? fmtDateIN(first20) : "—"}, 50 DMA from {first50 ? fmtDateIN(first50) : "—"},
            200 DMA from {first200 ? fmtDateIN(first200) : "—"}). Early rows are not back-filled
            with estimates.
          </li>
          <li>
            <span className="font-medium text-ink">52-week windows:</span>{" "}
            {valid52.length > 0
              ? `valid from ${fmtDateIN(valid52[0][0])} (${valid52.length} sessions so far).`
              : "require 252 sessions of history and are not yet available."}{" "}
            Inclusive high/low counts and 12M RS components are only meaningful once that window is
            full.
          </li>
          <li>
            <span className="font-medium text-ink">Universe:</span> active NSE mainboard stocks
            (series EQ, BE, BZ) from the exchange equity master; ETFs, REITs/InvITs and inactive
            scrips are excluded. Prices use split/bonus-adjusted closes where a verified corporate
            action exists; unverified jumps are flagged on Data Health instead of being adjusted.
          </li>
        </ul>
      </Panel>
    </div>
  );
}
