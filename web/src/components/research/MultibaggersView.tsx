"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, TrendingUp } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn, fmtDateIN, fmtNum } from "@/lib/format";
import {
  fmtInrPrice,
  fmtMultiple,
  traitLabel,
  type MultibaggerEpisode,
  type MultibaggerSummary,
  type TraitRow,
} from "@/lib/research";
import { Badge } from "@/components/ui/Badge";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { StatTile } from "@/components/ui/StatTile";
import { Callout } from "@/components/ui/StateViews";
import { TooltipCard } from "@/components/charts/ChartBits";

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

function pctText(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
  const v = Number(n);
  return `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

function TonePct({ n, digits = 1 }: { n: number | null | undefined; digits?: number }) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return <span className="text-subtle">—</span>;
  return (
    <span className={cn("tabular-nums", Number(n) > 0 ? "text-pos" : Number(n) < 0 ? "text-neg" : "text-ink")}>
      {pctText(n, digits)}
    </span>
  );
}

function traitBarWidth(row: TraitRow, value: number | null): number {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return 0;
  const vals = [row.baseline, row.five_to_ten, row.ten_plus]
    .filter((v): v is number => v !== null && v !== undefined && !Number.isNaN(Number(v)))
    .map((v) => Math.abs(v));
  const max = Math.max(...vals, 0.0001);
  return Math.max(2, (Math.abs(value) / max) * 100);
}

function TraitCell({ row, value, tone }: { row: TraitRow; value: number | null; tone: "neutral" | "info" | "brand" }) {
  const barColor = tone === "neutral" ? "bg-subtle/60" : tone === "info" ? "bg-info" : "bg-brand";
  return (
    <td className="px-3 py-2.5 align-middle">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium tabular-nums text-ink">{traitLabel(row, tone === "neutral" ? "baseline" : tone === "info" ? "five_to_ten" : "ten_plus")}</span>
      </div>
      {row.format !== "int" && (
        <div className="mt-1.5 h-1.5 w-full max-w-[150px] overflow-hidden rounded-full bg-surface-muted">
          <div
            className={cn("h-full rounded-full", barColor)}
            style={{ width: `${traitBarWidth(row, value)}%` }}
          />
        </div>
      )}
    </td>
  );
}

function WaveChart({ data }: { data: Array<{ year: string; five_to_ten: number; ten_plus: number; total: number }> }) {
  return (
    <div className="h-[250px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 2, left: -14 }} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke="var(--grid)" strokeDasharray="3 3" />
          <XAxis
            dataKey="year"
            tickLine={false}
            axisLine={{ stroke: "var(--line)" }}
            tick={{ fill: "var(--subtle)", fontSize: 10 }}
            interval={0}
            tickFormatter={(v) => `'${String(v).slice(2)}`}
            dy={6}
          />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={34} tick={{ fill: "var(--subtle)", fontSize: 10 }} />
          <Tooltip
            cursor={{ fill: "var(--surface-muted)", opacity: 0.45 }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0]?.payload as { year?: string; five_to_ten?: number; ten_plus?: number; total?: number } | undefined;
              if (!row?.year) return null;
              return (
                <TooltipCard
                  title={`Entries in ${row.year}`}
                  rows={[
                    { label: "5–10× episodes", value: fmtNum(row.five_to_ten ?? 0, 0), color: "var(--info)" },
                    { label: "10×+ episodes", value: fmtNum(row.ten_plus ?? 0, 0), color: "var(--brand)" },
                    { label: "All 5×+ episodes", value: fmtNum(row.total ?? 0, 0) },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="five_to_ten" stackId="a" fill="var(--info)" fillOpacity={0.85} isAnimationActive={false} />
          <Bar dataKey="ten_plus" stackId="a" fill="var(--brand)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function EpisodeRow({ row, rank }: { row: MultibaggerEpisode; rank: number }) {
  return (
    <tr className="border-b border-line/60 last:border-0 hover:bg-surface-muted/40">
      <td className="px-3 py-2 text-[11px] tabular-nums text-subtle">{rank}</td>
      <td className="px-3 py-2">
        <div className="flex items-baseline gap-1.5">
          <Link
            href={`/stocks/${encodeURIComponent(row.symbol)}`}
            className="font-mono text-[12px] font-semibold text-ink hover:text-brand"
          >
            {row.symbol}
          </Link>
          <span className="max-w-[180px] truncate text-[11px] text-muted" title={row.company_name}>
            {row.company_name}
          </span>
        </div>
      </td>
      <td className="px-3 py-2 text-[11px] text-muted">{row.sector === "Unclassified" ? "—" : row.sector}</td>
      <td className={cn(TD, "text-[11px]")}>
        <span title={`Base close ${fmtInrPrice(row.entry_close)}`}>{fmtDateIN(row.entry_date)}</span>
      </td>
      <td className={cn(TD, "text-[11px]")}>
        <span title={`Exit close ${fmtInrPrice(row.exit_close)}`}>{fmtDateIN(row.exit_date)}</span>
      </td>
      <td className="px-3 py-2 text-[11px] tabular-nums text-muted">
        {fmtInrPrice(row.entry_close)} → {fmtInrPrice(row.exit_close)}
      </td>
      <td className="px-3 py-2 text-right">
        <span className="rounded-md bg-brand-soft px-1.5 py-0.5 text-[12px] font-semibold tabular-nums text-brand">
          {fmtMultiple(row.multiple)}
        </span>
      </td>
      <td className="px-3 py-2 text-right text-[12px] font-medium tabular-nums text-ink">{fmtMultiple(row.peak_multiple)}</td>
      <td className="px-3 py-2 text-right text-[12px] tabular-nums text-ink">
        {row.years_to_5x !== null ? `${row.years_to_5x.toFixed(1)} yrs` : "—"}
      </td>
      <td className="px-3 py-2 text-right text-[12px] tabular-nums text-neg">{row.max_drawdown_pct.toFixed(1)}%</td>
      <td className="px-3 py-2 text-right text-[12px] tabular-nums">
        {row.benchmark_multiple !== null ? (
          <span className="text-muted">{fmtMultiple(row.benchmark_multiple)}</span>
        ) : (
          <span className="text-subtle">—</span>
        )}
      </td>
    </tr>
  );
}

export function MultibaggersView({
  summary,
  rows,
  caveats,
  asOf,
}: {
  summary: MultibaggerSummary;
  rows: MultibaggerEpisode[];
  caveats: string;
  asOf: string | null;
}) {
  const [showAll, setShowAll] = useState(false);
  const [onlyTen, setOnlyTen] = useState(false);

  const waveData = useMemo(
    () =>
      (summary.wave ?? []).map((w) => ({
        year: w.label,
        five_to_ten: Math.max(0, w.episodes - w.episodes_10x),
        ten_plus: w.episodes_10x,
        total: w.episodes,
      })),
    [summary.wave],
  );

  const filteredRows = useMemo(
    () => (onlyTen ? rows.filter((r) => r.multiple >= (summary.ten_threshold ?? 10)) : rows),
    [rows, onlyTen, summary.ten_threshold],
  );
  const visibleRows = showAll ? filteredRows : filteredRows.slice(0, 25);
  const maxSectorEpisodes = Math.max(1, ...(summary.sectors ?? []).map((s) => s.episodes));
  const bench5y = summary.benchmark_trailing?.["5y"] ?? null;
  const benchLabel = summary.benchmark_symbol.replace("NIFTY_", "Nifty ");

  const benchText =
    bench5y !== null && bench5y !== undefined
      ? `Trailing 5-year ${benchLabel} price return to ${asOf ? fmtDateIN(asOf) : "archive end"}: ${pctText(bench5y)}. Median episode return was ${fmtMultiple(summary.median_multiple)} (benchmark median over the same windows ${summary.median_episode_benchmark_pct !== null ? pctText(summary.median_episode_benchmark_pct) : "—"}).`
      : "Benchmark rows are unavailable where the index series does not cover the window.";

  return (
    <div className="space-y-5">
      <Callout tone="warn" title="Survivorship bias — read before using any number below">
        {caveats}{" "}
        <span className="text-muted">
          The 5× base rate ({(summary.base_rate_5x_pct ?? 0).toFixed(1)}% of {fmtNum(summary.windows, 0)} overlapping monthly windows)
          and episode counts are therefore <strong className="font-semibold text-ink">upper-bound illustrations</strong>, not achievable portfolio returns.
        </span>
      </Callout>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <StatTile
          label="5× episodes"
          value={fmtNum(summary.episodes_5x, 0)}
          tone="brand"
          sub={`${fmtNum(summary.unique_stocks_5x, 0)} stocks · ${summary.rows_truncated ? `top ${rows.length} of ${summary.rows_total}` : `${summary.rows_total} rows`} shown`}
        />
        <StatTile
          label="10× episodes"
          value={fmtNum(summary.episodes_10x, 0)}
          tone="info"
          sub={`${fmtNum(summary.unique_stocks_10x, 0)} stocks reached ≥10× in their 5Y window`}
        />
        <StatTile
          label="Median 5Y multiple"
          value={fmtMultiple(summary.median_multiple)}
          sub={`Peak inside window: median ${fmtMultiple(summary.median_peak_multiple)}`}
        />
        <StatTile
          label="Median time to 5×"
          value={summary.median_years_to_5x !== null ? `${summary.median_years_to_5x.toFixed(1)} yrs` : "—"}
          sub={`From month-start base · ${fmtNum(summary.windows, 0)} monthly windows tested`}
        />
        <StatTile
          label="Worst drawdown en route"
          value={summary.median_max_drawdown_pct !== null ? `${summary.median_max_drawdown_pct.toFixed(1)}%` : "—"}
          tone="neg"
          sub="Median max peak-to-trough drawdown inside the 5-year episode window"
        />
        <StatTile
          label="Base rate · 5× windows"
          value={summary.base_rate_5x_pct !== null ? `${summary.base_rate_5x_pct.toFixed(1)}%` : "—"}
          tone="warn"
          sub={`${fmtNum(summary.windows_5x, 0)} of ${fmtNum(summary.windows, 0)} monthly windows · 10×: ${(summary.base_rate_10x_pct ?? 0).toFixed(1)}%`}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.25fr_1fr]">
        <Panel>
          <PanelHeader
            eyebrow="Entry-year waves"
            title="When did the 5-year runs start?"
            subtitle={`Non-overlapping 5-year episodes grouped by entry year · ${fmtDateIN(summary.archive_start)} → ${fmtDateIN(summary.archive_end)} · universe: ${fmtNum(summary.universe_stocks, 0)} current active stocks (${fmtNum(summary.stocks_with_5y_window, 0)} with a full 5-year window)`}
            right={
              <div className="flex items-center gap-3 text-[10.5px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-info" /> 5–10×
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-brand" /> 10×+
                </span>
              </div>
            }
          />
          <div className="px-4 pb-4 pt-3">
            <WaveChart data={waveData} />
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            eyebrow="Sector mix"
            title="Where the episode stocks sit today"
            subtitle={
              <>
                Current sector labels (NSE industry for index members). Available for{" "}
                {fmtNum(summary.sector_labeled_stocks ?? 0, 0)} of {fmtNum(summary.universe_stocks, 0)} stocks
                ({fmtNum(summary.sector_coverage_pct ?? 0, 1)}%); {(summary.episodes_unclassified ?? 0) > 0
                  ? `${fmtNum(summary.episodes_unclassified ?? 0, 0)} of ${fmtNum(summary.episodes_5x, 0)} episodes are unclassified and omitted.`
                  : "all episodes are classified."}
              </>
            }
          />
          <div className="space-y-2.5 px-5 py-4">
            {(summary.sectors ?? []).slice(0, 10).map((s) => (
              <div key={s.sector}>
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="truncate font-medium text-ink">{s.sector}</span>
                  <span className="shrink-0 tabular-nums text-muted">
                    <span className="font-semibold text-ink">{fmtNum(s.episodes, 0)}</span> episodes · {fmtNum(s.stocks, 0)} stocks
                    {s.episodes_10x > 0 && <span className="ml-1 text-brand">· {s.episodes_10x} at 10×+</span>}
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                  <div
                    className="h-full rounded-full bg-brand/80"
                    style={{ width: `${(s.episodes / maxSectorEpisodes) * 100}%` }}
                  />
                </div>
              </div>
            ))}
            {(summary.sectors ?? []).length === 0 && (
              <p className="text-xs text-muted">No sector-classified episodes are available.</p>
            )}
          </div>
        </Panel>
      </div>

      <Panel>
        <PanelHeader
          eyebrow="Traits at entry · descriptive, not predictive"
          title="What did multibaggers look like at the starting line?"
          subtitle="Every 5-year window of every stock is the baseline. Episodes are bucketed by their 5-year multiple. Traits are measured at the month-start base close — they describe where past winners started, not a signal that causes future returns."
          right={<Badge tone="brand">Calculated · study_v1.0</Badge>}
        />
        <div className="thin-scroll overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Trait</th>
                <th className={TH}>Baseline · all windows</th>
                <th className={TH}>Episodes · 5–10×</th>
                <th className={TH}>Episodes · 10×+</th>
              </tr>
            </thead>
            <tbody>
              {(summary.trait_table ?? []).map((row) => (
                <tr key={row.key} className="border-b border-line/60 last:border-0">
                  <td className="px-3 py-2.5 text-[12px] text-muted">{row.label}</td>
                  <TraitCell row={row} value={row.baseline} tone="neutral" />
                  <TraitCell row={row} value={row.five_to_ten} tone="info" />
                  <TraitCell row={row} value={row.ten_plus} tone="brand" />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-5 py-3 text-[11px] leading-relaxed text-muted">
          {traitReading(summary)} {benchText}
        </p>
      </Panel>

      <Panel>
        <PanelHeader
          eyebrow="Biggest risers"
          title="The largest 5-year multiples in the archive"
          subtitle="Entry is the first trading day of the base month; exit is the close 5 calendar years later. Peak multiple is the highest close inside the window. Nifty 500 over the same window is shown for context. Click a symbol to open its page."
          right={
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-muted">
              <input
                type="checkbox"
                checked={onlyTen}
                onChange={(e) => {
                  setOnlyTen(e.target.checked);
                  setShowAll(false);
                }}
                className="h-3.5 w-3.5 accent-[var(--brand)]"
              />
              Only 10×+ ({(summary.episodes_10x ?? 0).toLocaleString("en-IN")})
            </label>
          }
        />
        <div className="thin-scroll max-h-[640px] overflow-auto">
          <table className="w-full min-w-[1080px] border-collapse">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="border-b border-line">
                <th className={TH}>#</th>
                <th className={TH}>Stock</th>
                <th className={TH}>Sector</th>
                <th className={TH}>Entry</th>
                <th className={TH}>Exit (+5Y)</th>
                <th className={TH}>Entry → exit</th>
                <th className={cn(TH, "text-right")}>5Y multiple</th>
                <th className={cn(TH, "text-right")}>Peak in window</th>
                <th className={cn(TH, "text-right")}>Time to 5×</th>
                <th className={cn(TH, "text-right")}>Worst DD</th>
                <th className={cn(TH, "text-right")}>{benchLabel} same window</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((r, i) => (
                <EpisodeRow key={`${r.symbol}-${r.entry_date}`} row={r} rank={i + 1} />
              ))}
              {visibleRows.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-xs text-muted">
                    No episodes match the current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3 text-[11px] text-muted">
          <span>
            Showing {fmtNum(visibleRows.length, 0)} of {fmtNum(filteredRows.length, 0)} stored rows
            {summary.rows_truncated ? ` · top ${rows.length} of ${fmtNum(summary.rows_total, 0)} episodes kept in Postgres` : ""}.
          </span>
          {filteredRows.length > 25 && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="rounded-lg border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface-muted"
            >
              {showAll ? "Show top 25 only" : `Show all ${fmtNum(filteredRows.length, 0)} rows`}
            </button>
          )}
        </div>
      </Panel>

      <Panel className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-4xl">
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">Method · study_v1.0</div>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">{summary.formula}</p>
            <p className="mt-2 text-[11px] leading-relaxed text-subtle">{caveatFooter(summary, asOf)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="brand">Calculated</Badge>
            <Link
              href="/market-data?tab=comebacks"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:text-brand-strong"
            >
              Comebacks study <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      </Panel>
    </div>
  );
}

function traitReading(summary: MultibaggerSummary): string {
  const above = (summary.trait_table ?? []).find((r) => r.key === "share_above_200dma");
  const near = (summary.trait_table ?? []).find((r) => r.key === "share_within_20pct_high");
  if (!above || !near || above.ten_plus === null || above.baseline === null || near.ten_plus === null || near.baseline === null) {
    return "Traits compare each episode bucket with every monthly window in the archive. They are descriptions of starting points, not causal signals.";
  }
  const lowerTrend = above.ten_plus < above.baseline;
  const lowerNearHigh = near.ten_plus < near.baseline;
  if (lowerTrend && lowerNearHigh) {
    return `Reading the table: the 10×+ bucket began with a lower share above its 200-DMA (${above.ten_plus.toFixed(1)}% vs ${above.baseline.toFixed(1)}% baseline) and a lower share within 20% of its 52-week high (${near.ten_plus.toFixed(1)}% vs ${near.baseline.toFixed(1)}%) — in this archive large runs frequently started from beaten-down bases rather than momentum leaders. With only ${fmtNum(summary.episodes_10x, 0)} 10×+ episodes the right-hand column is a small sample and very sensitive to the survivorship bias above.`;
  }
  if (!lowerTrend && !lowerNearHigh) {
    return `Reading the table: the 10×+ bucket began with a higher share above its 200-DMA (${above.ten_plus.toFixed(1)}% vs ${above.baseline.toFixed(1)}% baseline) and a higher share within 20% of its 52-week high (${near.ten_plus.toFixed(1)}% vs ${near.baseline.toFixed(1)}%) than the baseline. With only ${fmtNum(summary.episodes_10x, 0)} 10×+ episodes the right-hand column is a small sample and very sensitive to the survivorship bias above.`;
  }
  return `Reading the table: start-of-episode traits are mixed rather than one-directional (above 200-DMA ${above.ten_plus.toFixed(1)}% vs ${above.baseline.toFixed(1)}% baseline; within 20% of 52-week high ${near.ten_plus.toFixed(1)}% vs ${near.baseline.toFixed(1)}%). With only ${fmtNum(summary.episodes_10x, 0)} 10×+ episodes the right-hand column is a small sample and very sensitive to the survivorship bias above.`;
}

function caveatFooter(summary: MultibaggerSummary, asOf: string | null): string {
  return `Snapshot as of ${asOf ? fmtDateIN(asOf) : "—"}. Equity prices: Yahoo Finance split/bonus-adjusted closes for the current active NSE mainboard list; benchmark: Nifty 500 price index from the Nifty Indices archive. Dividends, transaction costs, taxes and liquidity are excluded; price multiples on very low-priced or illiquid microcaps can be extreme. Re-run on the Mac with \`alphadesk run-studies\` after refreshing the archive.`;
}

export { TrendingUp };
