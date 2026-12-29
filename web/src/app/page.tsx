import Link from "next/link";
import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react";
import { configuredDbStatus } from "@/lib/db";
import { listLatestReports, type ReportListItem } from "@/lib/reports-server";
import { reportStatusMeta, reportTypeMeta, fmtReportDay } from "@/lib/reports";
import {
  getBenchmarkCards,
  getBreadthHistory,
  getDashboardSectorMovers,
  getFreshnessMap,
  type FreshnessRow,
} from "@/lib/queries";
import { cn, fmtDateIN, fmtDateShortIN, fmtIstStamp, fmtNum, fmtPct } from "@/lib/format";
import { breadthLabelTone } from "@/lib/ui";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { StatTile } from "@/components/ui/StatTile";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { BenchmarkSparkline } from "@/components/charts/BenchmarkSparkline";
import { BreadthHeatmap, heatDistribution } from "@/components/charts/BreadthHeatmap";
import { BreadthGauge } from "@/components/charts/BreadthGauge";
import { HighsLowsChartLazy as HighsLowsChart } from "@/components/charts/HighsLowsChartLazy";

export const dynamic = "force-dynamic";

export const metadata = { title: "Dashboard" };

function ChangeLine({
  points,
  pct,
  className,
}: {
  points: number | null;
  pct: number | null;
  className?: string;
}) {
  if (points === null && pct === null) {
    return <span className={cn("text-xs text-subtle", className)}>Change unavailable</span>;
  }
  const up = (pct ?? points ?? 0) >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-[12.5px] font-medium tabular-nums",
        up ? "text-pos" : "text-neg",
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {points !== null && <span>{up ? "+" : "−"}{fmtNum(Math.abs(points), 2)}</span>}
      {pct !== null && <span className="opacity-90">({fmtPct(pct)})</span>}
    </span>
  );
}

function Valuation({
  label,
  value,
  digits = 2,
  suffix = "",
}: {
  label: string;
  value: number | null;
  digits?: number;
  suffix?: string;
}) {
  return (
    <div title="Published by NSE in the latest daily index snapshot only — not available for historical sessions.">
      <dt className="text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">{label}</dt>
      <dd className="mt-0.5 text-[13px] font-medium tabular-nums text-ink">
        {value === null ? "—" : `${fmtNum(value, digits)}${suffix}`}
      </dd>
    </div>
  );
}

function DmaRow({
  label,
  pct,
  above,
  eligible,
  tone,
}: {
  label: string;
  pct: number | null;
  above: number;
  eligible: number;
  tone: "brand" | "info" | "pos";
}) {
  const width = pct === null ? 0 : Math.min(100, Math.max(0, pct));
  const barTone = pct === null ? "bg-line" : pct >= 60 ? "bg-pos" : pct < 40 ? "bg-neg" : "bg-warn";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted">{label}</span>
        <span className="tabular-nums font-semibold text-ink">
          {pct === null ? "—" : `${fmtNum(pct, 1)}%`}
          <span className="ml-1.5 text-[10px] font-normal text-subtle">
            {eligible > 0 ? `${fmtNum(above, 0)} / ${fmtNum(eligible, 0)}` : "warm-up"}
          </span>
        </span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
        <div className={cn("h-full rounded-full", barTone)} style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}

export default async function DashboardPage() {
  const db = configuredDbStatus();
  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Dashboard"
          title="Indian equities at a glance"
          description="Benchmark closes, equal-weight market breadth and sectoral moves from the latest completed NSE session."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  const data = await Promise.all([
    getBenchmarkCards(),
    getBreadthHistory(130),
    getDashboardSectorMovers(),
    getFreshnessMap(),
    listLatestReports(4).catch(() => [] as ReportListItem[]),
  ]).then(
    (v) => ({ ok: true as const, v }),
    (err: unknown) => ({ ok: false as const, err: err instanceof Error ? err : new Error(String(err)) }),
  );
  if (!data.ok) {
    return (
      <>
        <PageHeader
          eyebrow="Dashboard"
          title="Indian equities at a glance"
          description="Benchmark closes, equal-weight market breadth and sectoral moves from the latest completed NSE session."
        />
        <DbDisconnected db={{ configured: true, connected: false, error: data.err.message }} />
      </>
    );
  }
  const [benchmarks, breadthHistory, sectors, freshness, latestReports] = data.v;

  const latest = breadthHistory.length > 0 ? breadthHistory[breadthHistory.length - 1] : null;
  const latestIndexDate = benchmarks.reduce<string | null>(
    (acc, b) => (b.latestDate && (!acc || b.latestDate > acc) ? b.latestDate : acc),
    null,
  );
  const heatRows = breadthHistory.slice(-125).map((r) => ({
    trade_date: r.trade_date,
    pct_above_50dma:
      r.pct_above_50dma === null ? null : Math.round(r.pct_above_50dma * 10) / 10,
    n_elig_50dma: r.n_elig_50dma,
  })) ?? [];
  const heatStats = heatRows.length > 0 ? heatDistribution(heatRows) : { weak: 0, mixed: 0, strong: 0, median: null };

  const hlItems =
    latest === null
      ? []
      : [
          { label: "1M", highs: latest.nh_1m, lows: latest.nl_1m },
          { label: "6M", highs: latest.nh_6m, lows: latest.nl_6m },
          { label: "52W", highs: latest.nh_52w, lows: latest.nl_52w },
        ];

  const sortedSectors = [...sectors].sort(
    (a, b) => (b.pct_change ?? -999) - (a.pct_change ?? -999),
  );
  const sectorLeaders = sortedSectors.slice(0, 6);
  const sectorLaggards = sortedSectors.slice(-6).reverse();

  const footerKeys = ["index_daily", "market_breadth", "daily_prices", "equity_master"];

  return (
    <>
      <PageHeader
        eyebrow="Dashboard · End of day"
        title="Indian equities at a glance"
        description={
          <>
            Benchmark closes, equal-weight market breadth and sectoral moves from the latest
            completed NSE session
            {latestIndexDate ? (
              <>
                {" "}
                (<span className="font-medium text-ink">{fmtDateIN(latestIndexDate)}</span>)
              </>
            ) : null}
            . Sourced index data from NSE / Nifty Indices; breadth metrics are calculated by
            AlphaDesk and labelled as such.
          </>
        }
        right={
          <>
            <FreshnessBadge status={freshness.index_daily?.status} />
            <span className="text-[11px] text-subtle">
              {freshness.index_daily?.last_success_at
                ? `Updated ${fmtIstStamp(freshness.index_daily.last_success_at)}`
                : "Not ingested yet"}
            </span>
          </>
        }
      />

      {/* Benchmark cards */}
      {benchmarks.length === 0 ? (
        <Panel>
          <EmptyState
            title="No benchmark closes yet"
            message="Index data has not been ingested. Run the engine backfill to load NSE and Nifty Indices closes."
          />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {benchmarks.map((b) => {
            const up = (b.pctChange ?? 0) >= 0;
            return (
              <Panel key={b.symbol} className="flex flex-col p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="truncate text-[14px] font-semibold tracking-tight text-ink">
                      {b.name}
                    </h2>
                    <div className="mt-0.5 text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">
                      {b.symbol.replace(/_/g, " ")}
                    </div>
                  </div>
                  <Badge tone="neutral" title="Sourced close, change and valuation from NSE / Nifty Indices">
                    Sourced
                  </Badge>
                </div>

                <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-[27px] font-semibold leading-none tracking-tight tabular-nums text-ink">
                    {fmtNum(b.close, 2)}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <ChangeLine points={b.pointsChange} pct={b.pctChange} />
                  <span className="text-[11px] text-subtle">
                    · {b.latestDate ? fmtDateShortIN(b.latestDate) : "—"}
                  </span>
                </div>

                <div className="mt-3 flex-1">
                  <BenchmarkSparkline data={b.sparkline} positive={up} />
                </div>

                <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3">
                  <Valuation label="P/E" value={b.peRatio} suffix="×" />
                  <Valuation label="P/B" value={b.pbRatio} suffix="×" />
                  <Valuation label="Div yield" value={b.divYield} suffix="%" />
                </dl>

                <div className="mt-3 flex items-center justify-between border-t border-line pt-3 text-[11px]">
                  <span className="text-muted" title="Close vs the highest index level of the trailing 252 sessions">
                    From 1Y high
                  </span>
                  <span className="font-medium tabular-nums text-ink">
                    {b.pctBelow1YHigh === null ? "—" : fmtPct(b.pctBelow1YHigh, 1)}
                  </span>
                </div>
                <div className="mt-2.5 flex items-center justify-between text-[10px] text-subtle">
                  <FreshnessBadge status={freshness.index_daily?.status} />
                  <span>60-session trend</span>
                </div>
              </Panel>
            );
          })}
        </div>
      )}

      {/* Latest automated reports (Phase 5) */}
      <Panel className="mt-5">
        <PanelHeader
          eyebrow="Automated reports · report_v1.0"
          title="Latest editions"
          subtitle="Holiday-aware 08:30 pre-market, 16:15 preliminary and 20:00 final briefs assembled deterministically from the stored datasets. Missing inputs are listed, never estimated."
          right={
            <Link
              href="/reports"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
            >
              All reports <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          }
        />
        <div className="px-5 py-4">
          {latestReports.length === 0 ? (
            <EmptyState
              title="No reports generated yet"
              message="Run alphadesk generate-report from the engine (or the scheduled GitHub Action) and the latest morning, preliminary and final editions will appear here."
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {latestReports.map((r) => {
                const st = reportStatusMeta(r.status);
                const tm = reportTypeMeta(r.report_type);
                const c = r.cover;
                const up = (c.nifty_pct ?? 0) >= 0;
                return (
                  <Link
                    key={r.report_id}
                    href={`/reports/${r.report_id}`}
                    className="card-muted group flex flex-col px-4 py-3.5 transition-colors hover:border-line-strong"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-brand">
                        {tm.short} · {tm.time}
                      </span>
                      <Badge tone={st.tone} dot>
                        {st.label}
                      </Badge>
                    </div>
                    <div className="mt-2 text-[11px] font-medium text-subtle">
                      {fmtReportDay(r.report_date, true)}
                      {r.revision > 1 ? ` · rev ${r.revision}` : ""}
                    </div>
                    <h3 className="mt-1 line-clamp-2 font-serif text-[19px] leading-[1.15] tracking-tight text-ink transition-colors group-hover:text-brand">
                      {r.title}
                    </h3>
                    <div className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-3 text-[11.5px]">
                      <span className="tabular-nums text-muted">
                        Nifty{" "}
                        <span className="font-semibold text-ink">
                          {c.nifty_close === null || c.nifty_close === undefined ? "—" : fmtNum(c.nifty_close, 2)}
                        </span>
                        {c.nifty_pct !== null && c.nifty_pct !== undefined && (
                          <span className={cn("ml-1 font-medium", up ? "text-pos" : "text-neg")}>{fmtPct(c.nifty_pct)}</span>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-subtle transition-colors group-hover:text-ink">
                        Read <ArrowRight className="h-3 w-3" aria-hidden />
                      </span>
                    </div>
                    {r.missing_total > 0 && (
                      <div className="mt-2 text-[10.5px] text-subtle">
                        {r.missing_pending > 0
                          ? `${r.missing_pending} pending · ${r.missing_unavailable} unavailable inputs listed`
                          : `${r.missing_unavailable} by-design unavailable input${r.missing_unavailable === 1 ? "" : "s"} listed`}
                      </div>
                    )}
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </Panel>

      {/* Breadth heatmap + gauge/latest session */}
      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(300px,0.85fr)]">
        <Panel>
          <PanelHeader
            eyebrow="Market breadth · Calculated"
            title="125-session breadth map"
            subtitle="Each square is one NSE mainboard session; colour is the share of eligible stocks closing above their 50-day average. Dashed squares are warm-up sessions without enough history."
            right={<FreshnessBadge status={freshness.market_breadth?.status} />}
          />
          <div className="px-5 py-4">
            {heatRows.length === 0 ? (
              <EmptyState
                title="No breadth sessions yet"
                message="Breadth is computed by the engine once daily prices exist. Run the backfill or daily job, then refresh."
              />
            ) : (
              <>
                <BreadthHeatmap rows={heatRows} maxCells={125} />
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {latest && (
                      <Badge tone={breadthLabelTone(latest.breadth_label)} dot>
                        {latest.breadth_label} breadth
                      </Badge>
                    )}
                    <span className="text-[11px] text-muted">
                      Last 125 sessions:{" "}
                      <span className="tabular-nums text-ink">{heatStats.weak}</span> weak ·{" "}
                      <span className="tabular-nums text-ink">{heatStats.mixed}</span> mixed ·{" "}
                      <span className="tabular-nums text-ink">{heatStats.strong}</span> strong
                      {heatStats.median !== null && (
                        <> · median {fmtNum(heatStats.median, 1)}% above 50 DMA</>
                      )}
                    </span>
                  </div>
                  <Link
                    href="/breadth"
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
                  >
                    Open Market Breadth <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </div>
              </>
            )}
          </div>
        </Panel>

        <div className="flex flex-col gap-5">
          <Panel>
            <PanelHeader
              eyebrow="Equal-weight · NSE mainboard"
              title="Breadth regime"
              subtitle="Share of stocks above their 50-day average, latest session."
              right={<FreshnessBadge status={freshness.market_breadth?.status} />}
            />
            <div className="flex flex-col items-center px-5 py-5">
              <BreadthGauge pct={latest?.pct_above_50dma ?? null} />
              <div className="mt-4 flex items-center gap-2">
                {latest ? (
                  <Badge tone={breadthLabelTone(latest.breadth_label)} dot>
                    {latest.breadth_label}
                  </Badge>
                ) : (
                  <Badge>No session</Badge>
                )}
                <span className="text-[11px] text-subtle">
                  Weak &lt; 40% · Mixed 40–60% · Strong ≥ 60%
                </span>
              </div>
            </div>
          </Panel>

          <Panel className="flex-1">
            <PanelHeader
              title="Latest session"
              subtitle={
                latest ? (
                  <>
                    Advancers vs decliners and moving-average participation on{" "}
                    <span className="font-medium text-ink">{fmtDateIN(latest.trade_date)}</span>.
                  </>
                ) : (
                  "No breadth row available."
                )
              }
            />
            <div className="px-5 py-4">
              {latest ? (
                <>
                  <div className="grid grid-cols-2 gap-2.5">
                    <StatTile
                      label="Advances"
                      value={fmtNum(latest.advances, 0)}
                      tone="pos"
                      hint="Stocks closing higher than their adjusted previous close"
                    />
                    <StatTile
                      label="Declines"
                      value={fmtNum(latest.declines, 0)}
                      tone="neg"
                      hint="Stocks closing lower than their adjusted previous close"
                    />
                    <StatTile
                      label="Unchanged"
                      value={fmtNum(latest.unchanged, 0)}
                      sub={`of ${fmtNum(latest.total_stocks, 0)} traded stocks`}
                    />
                    <StatTile
                      label="Advance / decline"
                      value={latest.ad_ratio === null ? "—" : `${fmtNum(latest.ad_ratio, 2)}×`}
                      tone={
                        latest.ad_ratio === null
                          ? "neutral"
                          : latest.ad_ratio >= 1
                            ? "pos"
                            : "neg"
                      }
                      sub={
                        latest.ad_ratio === null
                          ? "No declining stocks"
                          : "Advances ÷ declines"
                      }
                    />
                  </div>
                  <div className="mt-4 space-y-3">
                    <DmaRow
                      label="Above 20 DMA"
                      pct={latest.pct_above_20dma}
                      above={latest.above_20dma}
                      eligible={latest.n_elig_20dma}
                      tone="info"
                    />
                    <DmaRow
                      label="Above 50 DMA"
                      pct={latest.pct_above_50dma}
                      above={latest.above_50dma}
                      eligible={latest.n_elig_50dma}
                      tone="brand"
                    />
                    <DmaRow
                      label="Above 200 DMA"
                      pct={latest.pct_above_200dma}
                      above={latest.above_200dma}
                      eligible={latest.n_elig_200dma}
                      tone="pos"
                    />
                  </div>
                </>
              ) : (
                <EmptyState title="No breadth row" message="Run the engine recompute to build breadth." />
              )}
            </div>
          </Panel>
        </div>
      </div>

      {/* Highs/lows + sector movers */}
      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <Panel>
          <PanelHeader
            eyebrow="Breadth thrust"
            title="Net new highs vs lows"
            subtitle="Stocks making new 1M, 6M and 52-week highs against those making new lows (inclusive, split-adjusted)."
            right={<FreshnessBadge status={freshness.market_breadth?.status} />}
          />
          <div className="px-5 py-4">
            {latest && hlItems.length > 0 ? (
              <>
                <HighsLowsChart items={hlItems} />
                <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3">
                  {hlItems.map((it) => {
                    const net = it.highs - it.lows;
                    return (
                      <div key={it.label} className="text-center">
                        <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                          {it.label} net
                        </div>
                        <div
                          className={cn(
                            "mt-0.5 text-[15px] font-semibold tabular-nums",
                            net > 0 ? "text-pos" : net < 0 ? "text-neg" : "text-ink",
                          )}
                        >
                          {net > 0 ? "+" : ""}
                          {fmtNum(net, 0)}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-3 text-[10.5px] leading-relaxed text-subtle">
                  Inclusive new-high/low counts: a stock can be counted in both if it traded at both
                  extremes. 52-week windows are only valid after 252 sessions of history.
                </p>
              </>
            ) : (
              <EmptyState title="No highs/lows yet" message="Breadth history is empty." />
            )}
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            eyebrow="Sourced · NSE sectoral indices"
            title="Sectoral movers"
            subtitle={
              sortedSectors.length > 0
                ? `Latest close and % change for ${sortedSectors.length} NSE sectoral indices, ranked.`
                : "Sectoral index closes are not loaded."
            }
            right={<FreshnessBadge status={freshness.index_daily?.status} />}
          />
          <div className="px-5 py-4">
            {sortedSectors.length === 0 ? (
              <EmptyState
                title="No sectoral indices"
                message="The daily index snapshot has not been ingested yet."
              />
            ) : (
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                {[
                  { title: "Leaders", items: sectorLeaders },
                  { title: "Laggards", items: sectorLaggards },
                ].map((group) => (
                  <div key={group.title}>
                    <div className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
                      {group.title === "Leaders" ? (
                        <ArrowUpRight className="h-3 w-3 text-pos" aria-hidden />
                      ) : (
                        <ArrowDownRight className="h-3 w-3 text-neg" aria-hidden />
                      )}
                      {group.title}
                    </div>
                    <ul className="divide-y divide-line">
                      {group.items.map((s) => {
                        const pct = s.pct_change;
                        return (
                          <li key={s.name} className="flex items-center justify-between gap-2 py-2">
                            <div className="min-w-0">
                              <div className="truncate text-[12.5px] font-medium text-ink">
                                {s.name}
                              </div>
                              <div className="text-[10.5px] tabular-nums text-subtle">
                                {fmtNum(s.close, 2)}
                                {s.pe_ratio !== null && (
                                  <> · P/E {fmtNum(s.pe_ratio, 1)}×</>
                                )}
                              </div>
                            </div>
                            <span
                              className={cn(
                                "shrink-0 text-[12.5px] font-semibold tabular-nums",
                                pct === null ? "text-subtle" : pct >= 0 ? "text-pos" : "text-neg",
                              )}
                            >
                              {pct === null ? "—" : fmtPct(pct, 2)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            )}
            {sortedSectors.some((s) => s.pct_change === null) && (
              <p className="mt-3 text-[10.5px] text-subtle">
                Some indices show “—” where the latest session was their first loaded close.
              </p>
            )}
          </div>
        </Panel>
      </div>

      {/* Datasets strip */}
      <Panel className="mt-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
            Datasets behind this page
          </div>
          <Link
            href="/data-health"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-muted transition-colors hover:text-ink"
          >
            Data Health <ArrowRight className="h-3 w-3" aria-hidden />
          </Link>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {footerKeys.map((key) => {
            const row: FreshnessRow | undefined = freshness[key];
            if (!row) return null;
            return (
              <div key={key} className="card-muted p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-ink">{row.display_name}</span>
                  <FreshnessBadge status={row.status} />
                </div>
                <div className="mt-1.5 text-[11px] leading-relaxed text-muted">
                  Latest data{" "}
                  <span className="tabular-nums text-ink">
                    {row.latest_data_date ? fmtDateIN(row.latest_data_date) : "—"}
                  </span>
                  <br />
                  Last run {row.last_success_at ? fmtIstStamp(row.last_success_at) : "—"}
                </div>
              </div>
            );
          })}
        </div>
      </Panel>
    </>
  );
}
