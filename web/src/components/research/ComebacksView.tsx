"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, RotateCcw, ShieldAlert } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn, fmtDateIN, fmtNum } from "@/lib/format";
import {
  fmtInrPrice,
  fmtMultiple,
  type ComebackCase,
  type ComebackRow,
  type ComebackSummary,
} from "@/lib/research";
import { Badge } from "@/components/ui/Badge";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { StatTile } from "@/components/ui/StatTile";
import { Callout } from "@/components/ui/StateViews";
import { TooltipCard } from "@/components/charts/ChartBits";

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

function CasePathChart({ kase }: { kase: ComebackCase }) {
  const points = kase.points ?? [];
  if (points.length < 2) {
    return (
      <div className="flex h-[132px] items-center justify-center rounded-lg border border-dashed border-line text-[11px] text-subtle">
        Price path unavailable
      </div>
    );
  }
  const m = kase.markers ?? {};
  return (
    <div className="h-[132px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 4, left: 8 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" strokeDasharray="3 3" />
          <XAxis dataKey="d" hide />
          <YAxis hide domain={["auto", "auto"]} />
          <Tooltip
            cursor={{ stroke: "var(--line-strong)", strokeDasharray: "3 3" }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0]?.payload as { d?: string; c?: number } | undefined;
              if (!row?.d) return null;
              return (
                <TooltipCard
                  title={fmtDateIN(row.d)}
                  rows={[{ label: "Close (split-adjusted)", value: fmtInrPrice(row.c), color: "var(--brand)" }]}
                />
              );
            }}
          />
          <Line type="monotone" dataKey="c" stroke="var(--brand)" strokeWidth={1.8} dot={false} isAnimationActive={false} />
          {m.peak && <ReferenceDot x={m.peak.d} y={m.peak.c} r={3.5} fill="var(--warn)" stroke="var(--surface)" strokeWidth={1.5} />}
          {m.trough && <ReferenceDot x={m.trough.d} y={m.trough.c} r={3.5} fill="var(--neg)" stroke="var(--surface)" strokeWidth={1.5} />}
          {m.reclaim && <ReferenceDot x={m.reclaim.d} y={m.reclaim.c} r={3.5} fill="var(--info)" stroke="var(--surface)" strokeWidth={1.5} />}
          {m.high && <ReferenceDot x={m.high.d} y={m.high.c} r={3.5} fill="var(--pos)" stroke="var(--surface)" strokeWidth={1.5} />}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function CaseCard({ kase, index }: { kase: ComebackCase; index: number }) {
  return (
    <Panel className="flex flex-col overflow-hidden">
      <div className="flex items-start justify-between gap-2 px-4 pb-2 pt-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] font-semibold text-subtle">CASE {String(index + 1).padStart(2, "0")}</span>
            <Badge tone="brand">{fmtMultiple(kase.rise_multiple ?? null)}</Badge>
          </div>
          <Link
            href={`/stocks/${encodeURIComponent(kase.symbol)}`}
            className="mt-1 block truncate font-serif text-[19px] leading-tight tracking-tight text-ink hover:text-brand"
          >
            {kase.company_name}
          </Link>
          <div className="mt-0.5 text-[10.5px] text-subtle">
            <span className="font-mono">{kase.symbol}</span> · {kase.sector === "Unclassified" ? "Sector unclassified" : kase.sector}
          </div>
        </div>
      </div>
      <div className="px-2">
        <CasePathChart kase={kase} />
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 px-4 pb-1 text-[10px] text-subtle">
        <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-warn" /> Peak</span>
        <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-neg" /> Trough</span>
        <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-info" /> Stage 2 reclaim</span>
        <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-pos" /> Recovery high</span>
      </div>
      <p className="px-4 pb-4 pt-2 text-[12px] leading-relaxed text-muted">{kase.narrative}</p>
    </Panel>
  );
}

function Row({
  row,
  rank,
}: {
  row: ComebackRow;
  rank: number;
}) {
  return (
    <tr className="border-b border-line/60 last:border-0 hover:bg-surface-muted/40">
      <td className="px-3 py-2 text-[11px] tabular-nums text-subtle">{rank}</td>
      <td className="px-3 py-2">
        <Link href={`/stocks/${encodeURIComponent(row.symbol)}`} className="font-mono text-[12px] font-semibold text-ink hover:text-brand">
          {row.symbol}
        </Link>
        <div className="max-w-[170px] truncate text-[10.5px] text-muted" title={row.company_name}>
          {row.company_name}
        </div>
      </td>
      <td className="px-3 py-2 text-[11px] text-muted">{row.sector === "Unclassified" ? "—" : row.sector}</td>
      <td className="px-3 py-2">
        <div className="text-[12px] tabular-nums text-ink">{fmtInrPrice(row.peak_close)}</div>
        <div className="text-[10.5px] text-subtle">{fmtDateIN(row.peak_date)}</div>
      </td>
      <td className="px-3 py-2">
        <div className="text-[12px] tabular-nums text-ink">{fmtInrPrice(row.trough_close)}</div>
        <div className="text-[10.5px] text-subtle">{fmtDateIN(row.trough_date)}</div>
      </td>
      <td className="px-3 py-2 text-right">
        <span className="rounded-md bg-neg-soft px-1.5 py-0.5 text-[11.5px] font-semibold tabular-nums text-neg">
          {row.fall_pct.toFixed(1)}%
        </span>
      </td>
      <td className="px-3 py-2 text-[11.5px] tabular-nums text-muted">{fmtDateIN(row.reclaim_date)}</td>
      <td className="px-3 py-2 text-right text-[12px] tabular-nums text-ink">{fmtNum(row.base_weeks, 1)} wks</td>
      <td className="px-3 py-2 text-right">
        <span className="rounded-md bg-brand-soft px-1.5 py-0.5 text-[12px] font-semibold tabular-nums text-brand">
          {fmtMultiple(row.rise_multiple)}
        </span>
      </td>
      <td className="px-3 py-2">
        <div className="text-[12px] tabular-nums text-ink">{fmtInrPrice(row.high_close)}</div>
        <div className="text-[10.5px] text-subtle">{fmtDateIN(row.high_date)}</div>
      </td>
      <td className="px-3 py-2 text-right text-[12px] tabular-nums text-muted">{row.rise_years.toFixed(1)} yrs</td>
      <td className="px-3 py-2 text-[11px] text-muted">
        <span className={row.reclaimed_old_peak ? "text-pos" : ""}>{row.old_peak_status}</span>
        <div className="text-[10.5px] text-subtle">
          {fmtDateIN(row.latest_date)} · {fmtInrPrice(row.latest_close)} ({row.off_high_pct >= 0 ? "+" : ""}
          {row.off_high_pct.toFixed(1)}% vs high)
        </div>
      </td>
    </tr>
  );
}

export function ComebacksView({
  summary,
  rows,
  cases,
  caveats,
  asOf,
}: {
  summary: ComebackSummary;
  rows: ComebackRow[];
  cases: ComebackCase[];
  caveats: string;
  asOf: string | null;
}) {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? rows : rows.slice(0, 25);
  const maxSector = Math.max(1, ...(summary.sector_breakdown ?? []).map((s) => s.comebacks));
  const maxRise = Math.max(1, ...(summary.rise_distribution ?? []).map((s) => s.count));
  const sectorTotal = (summary.sector_breakdown ?? []).reduce((a, s) => a + s.comebacks, 0);
  const classified = useMemo(
    () => summary.sector_breakdown ?? [],
    [summary.sector_breakdown],
  );

  return (
    <div className="space-y-5">
      <Callout tone="warn" icon={<ShieldAlert className="h-4 w-4" />} title="The most survivorship-biased study on this site — read first">
        {caveats}{" "}
        <span className="text-muted">
          Of {fmtNum(summary.stocks_with_90pct_fall, 0)} current active stocks that ever fell ≥{(summary.drawdown_threshold_pct ?? 90).toFixed(0)}% from a peak inside the archive,{" "}
          <strong className="font-semibold text-ink">{fmtNum(summary.comebacks, 0)}</strong> ({fmtNum(summary.share_of_fallers_recovered_pct ?? 0, 1)}%) later rose {summary.rise_threshold ?? 5}× from a low with a Stage 2 reclaim. That headline share is an artefact of survivors being the only stocks in the archive — not the odds a real investor faced at the trough.
        </span>
      </Callout>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <StatTile
          label="Deep fallers in archive"
          value={fmtNum(summary.stocks_with_90pct_fall, 0)}
          tone="warn"
          sub={`Current active stocks that fell ≥${(summary.drawdown_threshold_pct ?? 90).toFixed(0)}% from a running peak · archive ${fmtNum(summary.archive_stocks, 0)} stocks`}
        />
        <StatTile
          label="Comebacks ≥5×"
          value={fmtNum(summary.comebacks, 0)}
          tone="brand"
          sub={`Trough → recovery high ≥${fmtNum(summary.rise_threshold ?? 5, 0)}× with a Stage 2 reclaim · ${summary.rows_truncated ? `top ${rows.length} of ${summary.rows_total}` : `${summary.rows_total} rows`}`}
        />
        <StatTile
          label="Median fall to trough"
          value={summary.median_fall_pct !== null ? `${summary.median_fall_pct.toFixed(1)}%` : "—"}
          tone="neg"
          sub="Median peak-to-trough decline of the comeback stocks"
        />
        <StatTile
          label="Median rise from trough"
          value={fmtMultiple(summary.median_rise_multiple)}
          sub={`Median time from trough to recovery high: ${summary.median_rise_years !== null ? `${summary.median_rise_years.toFixed(1)} yrs` : "—"}`}
        />
        <StatTile
          label="Median base to Stage 2"
          value={summary.median_base_weeks !== null ? `${summary.median_base_weeks.toFixed(1)} wks` : "—"}
          sub="Trough → first close above a rising 50/200-DMA stack"
        />
        <StatTile
          label="Reclaimed old peak"
          value={fmtNum(summary.reclaimed_old_peak_count, 0)}
          tone="info"
          sub={`${fmtNum(summary.reclaimed_old_peak_pct ?? 0, 1)}% of comebacks eventually traded back above the old peak`}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel>
          <PanelHeader
            eyebrow="Rise from trough"
            title="How large were the recoveries?"
            subtitle={`Distribution of trough → recovery-high multiples among the ${fmtNum(summary.comebacks, 0)} comeback stocks.`}
          />
          <div className="space-y-3 px-5 py-4">
            {(summary.rise_distribution ?? []).map((b) => (
              <div key={b.label}>
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-medium text-ink">{b.label}</span>
                  <span className="tabular-nums text-muted"><span className="font-semibold text-ink">{fmtNum(b.count, 0)}</span> stocks</span>
                </div>
                <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                  <div className="h-full rounded-full bg-brand" style={{ width: `${(b.count / maxRise) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            eyebrow="Sector mix"
            title="Where the comeback stocks sit today"
            subtitle={`Current sector labels (NSE industry for index members). Classified comebacks: ${fmtNum(sectorTotal, 0)} of ${fmtNum(summary.comebacks, 0)}. Unclassified names are omitted.`}
          />
          <div className="space-y-2.5 px-5 py-4">
            {classified.slice(0, 8).map((s) => (
              <div key={s.sector}>
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="truncate font-medium text-ink">{s.sector}</span>
                  <span className="tabular-nums text-muted">{fmtNum(s.comebacks, 0)} stocks</span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                  <div className="h-full rounded-full bg-info" style={{ width: `${(s.comebacks / maxSector) * 100}%` }} />
                </div>
              </div>
            ))}
            {classified.length === 0 && <p className="text-xs text-muted">No sector-classified comebacks.</p>}
          </div>
        </Panel>
      </div>

      {cases.length > 0 && (
        <div>
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">Case studies · illustrative, not endorsements</div>
              <h2 className="mt-0.5 font-serif text-[26px] leading-tight tracking-tight text-ink">Six second acts</h2>
            </div>
            <span className="text-[11px] text-subtle">Each path is drawn from the stock&apos;s peak through {asOf ? fmtDateIN(asOf) : "the archive end"}; split-adjusted closes.</span>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {cases.map((k, i) => (
              <CaseCard key={k.symbol} kase={k} index={i} />
            ))}
          </div>
        </div>
      )}

      <Panel>
        <PanelHeader
          eyebrow="Comeback table"
          title={`Stocks that fell ≥${(summary.drawdown_threshold_pct ?? 90).toFixed(0)}% then rose ≥${fmtNum(summary.rise_threshold ?? 5, 0)}× with a Stage 2 reclaim`}
          subtitle="One row per stock (its highest trough-to-high multiple). Base weeks = trough to the first Stage 2 reclaim. Old-peak status compares the recovery high with the prior peak. Latest close is at the archive end."
          right={<Badge tone="brand">Calculated · study_v1.0</Badge>}
        />
        <div className="thin-scroll max-h-[620px] overflow-auto">
          <table className="w-full min-w-[1360px] border-collapse">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="border-b border-line">
                <th className={TH}>#</th>
                <th className={TH}>Stock</th>
                <th className={TH}>Sector</th>
                <th className={TH}>Peak</th>
                <th className={TH}>Trough</th>
                <th className={cn(TH, "text-right")}>Fall</th>
                <th className={TH}>Stage 2 reclaim</th>
                <th className={cn(TH, "text-right")}>Base</th>
                <th className={cn(TH, "text-right")}>Rise from low</th>
                <th className={TH}>Recovery high</th>
                <th className={cn(TH, "text-right")}>Rise time</th>
                <th className={TH}>Old peak status</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r, i) => (
                <Row key={r.symbol} row={r} rank={i + 1} />
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={12} className="px-4 py-8 text-center text-xs text-muted">
                    No comeback episodes meet the thresholds in this archive.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3 text-[11px] text-muted">
          <span>
            Showing {fmtNum(visible.length, 0)} of {fmtNum(rows.length, 0)} stored rows
            {summary.rows_truncated ? ` · top ${rows.length} of ${fmtNum(summary.rows_total, 0)} comebacks kept in Postgres` : ""}.
          </span>
          {rows.length > 25 && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="rounded-lg border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface-muted"
            >
              {showAll ? "Show top 25 only" : `Show all ${fmtNum(rows.length, 0)} rows`}
            </button>
          )}
        </div>
      </Panel>

      <Panel className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-4xl">
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">Method · study_v1.0</div>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              <span className="font-medium text-ink">Drawdown:</span> {summary.formula}. <span className="font-medium text-ink">Stage 2:</span> {summary.stage2_rule}.
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-subtle">
              Snapshot as of {asOf ? fmtDateIN(asOf) : "—"}. Price closes are split/bonus-adjusted (Yahoo Finance) and exclude dividends, costs, taxes and liquidity. A {fmtNum(summary.rise_threshold ?? 5, 0)}× price rise from a 90%-down low still leaves the stock {((1 / (summary.rise_threshold ?? 5)) * 100).toFixed(0)}% of its old peak at the recovery high unless it runs further. Where the running peak is the first archive day, the true peak may be older than the archive. Current sector labels and current index membership are used throughout. Descriptive history, not a forecast or advice.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="brand">Calculated</Badge>
            <Link
              href="/market-data?tab=multibaggers"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:text-brand-strong"
            >
              Multibaggers study <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      </Panel>
    </div>
  );
}

// Icons referenced for visual parity when this view is embedded elsewhere.
export { RotateCcw };
