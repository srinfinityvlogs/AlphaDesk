import Link from "next/link";
import { ArrowDownRight, ArrowLeft, ArrowUpRight, ExternalLink, Minus } from "lucide-react";
import type { SectorDetailPayload } from "@/lib/queries";
import {
  indexSlug,
  ordinal,
  peBand,
  quadrantTone,
  type SectorCoverage,
} from "@/lib/sectors";
import { cn, fmtDateIN, fmtNum, fmtPct, fmtSignedInt } from "@/lib/format";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import { Callout, EmptyState } from "@/components/ui/StateViews";
import { StatTile } from "@/components/ui/StatTile";

const TH =
  "whitespace-nowrap px-3 py-2.5 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TH_R = cn(TH, "text-right");
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";
const TD_R = cn(TD, "text-right");

function signedTone(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  if (v > 0) return "text-pos";
  if (v < 0) return "text-neg";
  return "text-muted";
}

function RankDelta({ oldRank, newRank }: { oldRank: number | null; newRank: number | null }) {
  if (oldRank === null || newRank === null) {
    return (
      <span className="inline-flex items-center gap-1 text-[12px] tabular-nums text-subtle">
        <Minus className="h-3.5 w-3.5" aria-hidden /> warm-up
      </span>
    );
  }
  const change = oldRank - newRank;
  if (change > 0) {
    return (
      <span className="inline-flex items-center gap-1 text-[13px] font-semibold tabular-nums text-pos">
        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
        #{oldRank} → #{newRank} ({fmtSignedInt(change)})
      </span>
    );
  }
  if (change < 0) {
    return (
      <span className="inline-flex items-center gap-1 text-[13px] font-semibold tabular-nums text-neg">
        <ArrowDownRight className="h-3.5 w-3.5" aria-hidden />
        #{oldRank} → #{newRank} ({fmtSignedInt(change)})
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[13px] font-medium tabular-nums text-muted">
      <Minus className="h-3.5 w-3.5" aria-hidden /> #{oldRank} → #{newRank} (0)
    </span>
  );
}

function RankTrailTile({
  label,
  oldRank,
  newRank,
  asOf,
}: {
  label: string;
  oldRank: number | null;
  newRank: number | null;
  asOf?: string | null;
}) {
  return (
    <div className="card-muted px-3.5 py-3">
      <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">{label}</div>
      <div className="mt-1.5">
        <RankDelta oldRank={oldRank} newRank={newRank} />
      </div>
      <div className="mt-1 text-[10.5px] text-subtle">
        {asOf ? `vs stored session ${fmtDateIN(asOf)}` : "not enough stored sessions yet"}
      </div>
    </div>
  );
}

export function SectorDetail({
  data,
  coverage,
  sectorStatus,
  indexStatus,
}: {
  data: SectorDetailPayload;
  coverage: SectorCoverage | null;
  sectorStatus: string | null;
  indexStatus: string | null;
}) {
  const { sector, snapshot, linkedIndex, fundamentals, topResults, constituents, upcomingEvents } = data;
  const thin =
    (snapshot?.members !== null && snapshot?.members !== undefined && snapshot.members < 5) ||
    Boolean(coverage?.thin_sectors?.includes(sector.code));
  const displayedConstituents = constituents.slice(0, 60);
  const latestFund = fundamentals[0] ?? null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/sectors"
          className="focus-ring inline-flex items-center gap-1.5 rounded text-[12px] font-medium text-muted underline-offset-2 hover:text-ink hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          All sectors
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-subtle">Benchmark</span>
          {data.benchmarks.map((b) => (
            <Link
              key={b.symbol}
              href={`/sectors?name=${encodeURIComponent(sector.name)}&benchmark=${encodeURIComponent(b.symbol)}`}
              className={cn(
                "focus-ring rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                b.symbol === data.benchmarkSymbol
                  ? "border-ink bg-ink text-bg"
                  : "border-line bg-surface-2 text-muted hover:text-ink",
              )}
            >
              {b.name}
            </Link>
          ))}
        </div>
      </div>

      {!snapshot ? (
        <Panel>
          <EmptyState
            title="No sector snapshot for this sector"
            message="Sector metrics have not been computed for this sector yet. Run `alphadesk recompute-sectors` after prices and benchmark history are loaded."
          />
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
            <StatTile
              label="RS-Ratio rank"
              value={snapshot.rank_pos !== null ? `#${snapshot.rank_pos}` : "—"}
              tone="brand"
              sub={`of ${snapshot.members ?? "—"} mapped members, vs ${data.benchmarkName ?? "benchmark"}`}
            />
            <StatTile
              label="RS-Ratio"
              value={snapshot.rs_ratio === null ? "—" : fmtNum(snapshot.rs_ratio, 2)}
              tone={snapshot.rs_ratio !== null && snapshot.rs_ratio >= 100 ? "pos" : "neg"}
              sub={snapshot.rs_ratio === null ? "warm-up" : snapshot.rs_ratio >= 100 ? "above 100 = outperforming benchmark" : "below 100 = underperforming benchmark"}
            />
            <StatTile
              label="RS-Momentum"
              value={snapshot.rs_momentum === null ? "—" : fmtNum(snapshot.rs_momentum, 2)}
              tone={snapshot.rs_momentum !== null && snapshot.rs_momentum >= 100 ? "pos" : "neutral"}
              sub={snapshot.quadrant ? `Quadrant: ${snapshot.quadrant}` : "warm-up"}
            />
            <StatTile
              label="1-day return"
              value={fmtPct(snapshot.ret_1d)}
              tone={(snapshot.ret_1d ?? 0) > 0 ? "pos" : (snapshot.ret_1d ?? 0) < 0 ? "neg" : "neutral"}
              sub="Equal-weight mapped members"
            />
            <StatTile
              label="4-week return"
              value={fmtPct(snapshot.ret_4w)}
              tone={(snapshot.ret_4w ?? 0) > 0 ? "pos" : (snapshot.ret_4w ?? 0) < 0 ? "neg" : "neutral"}
              sub="20 sessions"
            />
            <StatTile
              label="Above 50 DMA"
              value={snapshot.pct_above_50dma === null ? "—" : `${fmtNum(snapshot.pct_above_50dma, 0)}%`}
              tone={snapshot.pct_above_50dma !== null && snapshot.pct_above_50dma >= 60 ? "pos" : "info"}
              sub={`${snapshot.eligible_50dma ?? 0} eligible members`}
            />
          </div>

          <Panel>
            <PanelHeader
              eyebrow="Calculated · sector_v1.0"
              title={`Rank rotation — ${sector.name}`}
              subtitle={
                <>
                  Snapshot <span className="font-medium text-ink">{fmtDateIN(data.tradeDate)}</span>{" "}
                  vs {data.benchmarkName ?? "benchmark"}. Positive change means the sector climbed the
                  RS-Ratio league table. {snapshot.members ?? 0} mapped members
                  {snapshot.strongest_symbol ? (
                    <>
                      {" "}· leader{" "}
                      <Link
                        href={`/stocks?symbol=${encodeURIComponent(snapshot.strongest_symbol)}`}
                        className="font-medium text-ink underline decoration-line underline-offset-2 hover:decoration-ink"
                      >
                        {snapshot.strongest_symbol}
                      </Link>{" "}
                      <span className={signedTone(snapshot.strongest_ret_1d)}>
                        {fmtPct(snapshot.strongest_ret_1d)}
                      </span>
                    </>
                  ) : null}
                </>
              }
              right={
                <>
                  {thin && <Badge tone="warn">Thin sample (&lt;5 members)</Badge>}
                  {snapshot.quadrant && <Badge tone={quadrantTone(snapshot.quadrant)} dot>{snapshot.quadrant}</Badge>}
                </>
              }
            />
            <div className="grid grid-cols-1 gap-2.5 px-4 py-4 sm:grid-cols-3 sm:px-5">
              <RankTrailTile
                label="7-session rank shift"
                oldRank={snapshot.rank_7d_ago}
                newRank={snapshot.rank_pos}
              />
              <RankTrailTile
                label="15-session rank shift"
                oldRank={snapshot.rank_15d_ago}
                newRank={snapshot.rank_pos}
              />
              <RankTrailTile
                label="30-session rank shift"
                oldRank={snapshot.rank_30d_ago}
                newRank={snapshot.rank_pos}
              />
            </div>
            <div className="border-t border-line px-4 py-3 text-[11.5px] text-muted sm:px-5">
              Breadth on the session:{" "}
              <span className="font-semibold text-pos">{fmtNum(snapshot.advances ?? 0, 0)} up</span> ·{" "}
              <span className="font-semibold text-neg">{fmtNum(snapshot.declines ?? 0, 0)} down</span> ·{" "}
              <span>{fmtNum(snapshot.unchanged ?? 0, 0)} unchanged</span>.{" "}
              <Link
                href={`/sectors?tab=shift`}
                className="font-medium text-brand hover:text-brand-strong"
              >
                See this sector in Sectoral Shift →
              </Link>
            </div>
          </Panel>
        </>
      )}

      {/* Linked official index */}
      <Panel>
        <PanelHeader
          eyebrow="Sourced valuation · Calculated returns & band"
          title="Linked Nifty sectoral index"
          subtitle={
            sector.linked_index_symbol
              ? `Official Nifty index proxy stored for this sector (${sector.linked_index_symbol}). Its equal-weight composite above is not the same as this cap-weighted index.`
              : "No exact Nifty sectoral index is linked to this sector code yet, so no index proxy is shown."
          }
          right={sector.linked_index_symbol ? <Badge tone="info">Proxy only</Badge> : undefined}
        />
        {linkedIndex ? (
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3 px-4 py-4 sm:px-5">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">Index</div>
              <Link
                href={`/indices/${indexSlug(linkedIndex.symbol)}`}
                className="focus-ring mt-0.5 inline-flex items-center gap-1 text-[14px] font-semibold text-ink underline-offset-2 hover:text-brand hover:underline"
              >
                {linkedIndex.name}
                <ExternalLink className="h-3 w-3" aria-hidden />
              </Link>
              <div className="text-[10.5px] text-subtle">Level as of {fmtDateIN(linkedIndex.level_date)}</div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">Level</div>
              <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-ink">{fmtNum(linkedIndex.close, 2)}</div>
              <div className={cn("text-[11px] tabular-nums", signedTone(linkedIndex.pct_change))}>
                {fmtPct(linkedIndex.pct_change)} today
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">P/E</div>
              <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-ink">
                {linkedIndex.pe_ratio === null ? "—" : fmtNum(linkedIndex.pe_ratio, 2)}
              </div>
              <div className="text-[10.5px] text-subtle">
                {linkedIndex.pe_percentile !== null && linkedIndex.pe_history_n >= 104
                  ? `${ordinal(linkedIndex.pe_percentile)} pct · ${peBand(linkedIndex.pe_percentile, linkedIndex.pe_history_n).label}`
                  : "7Y band warming up"}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">P/B</div>
              <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-ink">
                {linkedIndex.pb_ratio === null ? "—" : fmtNum(linkedIndex.pb_ratio, 2)}
              </div>
              <div className="text-[10.5px] text-subtle">as of {linkedIndex.valuation_date ? fmtDateIN(linkedIndex.valuation_date) : "—"}</div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">Div yield</div>
              <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-ink">
                {linkedIndex.div_yield === null ? "—" : `${fmtNum(linkedIndex.div_yield, 2)}%`}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">1Y return</div>
              <div className={cn("mt-0.5 text-[15px] font-semibold tabular-nums", signedTone(linkedIndex.ret_1y))}>
                {fmtPct(linkedIndex.ret_1y)}
              </div>
            </div>
          </div>
        ) : (
          <div className="px-4 py-4 text-[12px] text-muted sm:px-5">
            {sector.linked_index_symbol
              ? `Index ${sector.linked_index_symbol} is linked but has no stored valuation snapshot yet.`
              : "This sector is tracked from its equal-weight stock composite only; no Nifty sectoral proxy is linked."}
          </div>
        )}
      </Panel>

      {/* Quarterly fundamentals */}
      <Panel>
        <PanelHeader
          eyebrow="Calculated · fund_v1.0 · partial coverage"
          title="Sector quarterly fundamentals"
          subtitle="Aggregated from stored quarterly results for mapped members. Coverage is partial while results ingestion expands; reported counts are shown for every quarter."
          right={
            latestFund ? <Badge tone="info">Latest: {latestFund.fy_label}</Badge> : <Badge tone="neutral">No results yet</Badge>
          }
        />
        {fundamentals.length === 0 ? (
          <div className="px-4 py-5 sm:px-5">
            <EmptyState
              title="No quarterly fundamentals for this sector yet"
              message="Run `alphadesk import-results-yahoo` (or import results files) and `alphadesk recompute-fundamentals` to populate sector fundamentals."
            />
          </div>
        ) : (
          <div className="thin-scroll overflow-x-auto px-4 py-4 sm:px-5">
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full min-w-[820px] border-collapse">
                <thead className="bg-surface-2">
                  <tr className="border-b border-line">
                    <th className={TH}>Quarter</th>
                    <th className={TH_R}>Reported</th>
                    <th className={TH_R}>Median sales YoY</th>
                    <th className={TH_R}>Median profit YoY</th>
                    <th className={TH_R}>Total revenue</th>
                    <th className={TH_R}>Total net profit</th>
                    <th className={TH_R}>Median OPM</th>
                    <th className={TH_R}>Blended rank</th>
                  </tr>
                </thead>
                <tbody>
                  {fundamentals.map((f) => (
                    <tr key={f.period_end} className="border-b border-line/70 last:border-0">
                      <td className="px-3 py-2 text-[12px]">
                        <div className="font-medium text-ink">{f.fy_label}</div>
                        <div className="text-[10px] text-subtle">period end {fmtDateIN(f.period_end)}</div>
                      </td>
                      <td className={TD_R}>
                        {fmtNum(f.reported_count, 0)} of {fmtNum(f.total_members, 0)}
                      </td>
                      <td className={cn(TD_R, signedTone(f.median_sales_yoy_pct))}>{fmtPct(f.median_sales_yoy_pct)}</td>
                      <td className={cn(TD_R, signedTone(f.median_profit_yoy_pct))}>{fmtPct(f.median_profit_yoy_pct)}</td>
                      <td className={TD_R}>
                        {f.total_revenue_cr === null ? "—" : `₹${fmtNum(f.total_revenue_cr, 0)} cr`}
                      </td>
                      <td className={TD_R}>
                        {f.total_net_profit_cr === null ? "—" : `₹${fmtNum(f.total_net_profit_cr, 0)} cr`}
                      </td>
                      <td className={TD_R}>{f.median_opm_pct === null ? "—" : `${fmtNum(f.median_opm_pct, 1)}%`}</td>
                      <td className={TD_R}>{f.blended_rank === null ? "—" : `#${f.blended_rank}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[10.5px] text-subtle">
              Median sales/profit YoY use companies with a stored year-ago comparison; totals sum reported members only.
              Blended rank compares sectors on profit and sales growth within the same quarter.
            </p>
          </div>
        )}
      </Panel>

      {/* Top results latest quarter */}
      <Panel>
        <PanelHeader
          eyebrow="Sourced · financial_results"
          title={`Top reported results${data.latestQuarter ? ` · ${fmtDateIN(data.latestQuarter)}` : ""}`}
          subtitle="Largest profit growth among this sector's mapped members in the latest quarter with stored results, ordered by profit YoY."
          right={<Badge tone="neutral">Showing {topResults.length}</Badge>}
        />
        {topResults.length === 0 ? (
          <div className="px-4 py-4 text-[12px] text-muted sm:px-5">
            No quarterly results are stored for this sector&apos;s members yet.
          </div>
        ) : (
          <div className="thin-scroll overflow-x-auto px-4 py-4 sm:px-5">
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full min-w-[760px] border-collapse">
                <thead className="bg-surface-2">
                  <tr className="border-b border-line">
                    <th className={TH}>Company</th>
                    <th className={TH_R}>Revenue</th>
                    <th className={TH_R}>Net profit</th>
                    <th className={TH_R}>Sales YoY</th>
                    <th className={TH_R}>Profit YoY</th>
                    <th className={TH}>Flag</th>
                  </tr>
                </thead>
                <tbody>
                  {topResults.map((r) => (
                    <tr key={`${r.symbol}-${r.period_end}`} className="border-b border-line/70 last:border-0">
                      <td className="px-3 py-2">
                        <Link
                          href={`/stocks?symbol=${encodeURIComponent(r.symbol)}`}
                          className="focus-ring rounded text-[12px] font-medium text-ink hover:text-brand hover:underline"
                        >
                          {r.symbol}
                        </Link>
                        <div className="max-w-[200px] truncate text-[10.5px] text-subtle">{r.company_name}</div>
                      </td>
                      <td className={TD_R}>{r.revenue_cr === null ? "—" : `₹${fmtNum(r.revenue_cr, 0)} cr`}</td>
                      <td className={TD_R}>{r.net_profit_cr === null ? "—" : `₹${fmtNum(r.net_profit_cr, 0)} cr`}</td>
                      <td className={cn(TD_R, signedTone(r.sales_yoy_pct))}>{fmtPct(r.sales_yoy_pct)}</td>
                      <td className={cn(TD_R, signedTone(r.profit_yoy_pct))}>{fmtPct(r.profit_yoy_pct)}</td>
                      <td className="px-3 py-2 text-[11px] text-muted">{r.profit_turn_flag ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Panel>

      {/* Constituents */}
      <Panel>
        <PanelHeader
          eyebrow="Sourced prices · Calculated indicators"
          title={`Mapped members — ${sector.name}`}
          subtitle={`${constituents.length} active mapped member${constituents.length === 1 ? "" : "s"}, ordered by 20-day average turnover. Showing the${displayedConstituents.length < constituents.length ? ` top ${displayedConstituents.length}` : " full list"}.`}
          right={<Badge tone="neutral">{constituents.length} members</Badge>}
        />
        {constituents.length === 0 ? (
          <div className="px-4 py-5 sm:px-5">
            <EmptyState
              title="No mapped members"
              message="No active stocks carry this sector label yet."
            />
          </div>
        ) : (
          <div className="px-4 py-4 sm:px-5">
            <div className="thin-scroll overflow-x-auto rounded-xl border border-line">
              <table className="w-full min-w-[860px] border-collapse">
                <thead className="bg-surface-2">
                  <tr className="border-b border-line">
                    <th className={TH}>Stock</th>
                    <th className={TH_R}>Close</th>
                    <th className={TH_R}>1 day</th>
                    <th className={TH_R}>1 month</th>
                    <th className={TH_R}>RSI (14)</th>
                    <th className={TH_R}>% from 52W high</th>
                    <th className={TH_R}>20D avg turnover</th>
                    <th className={TH}>Stage</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedConstituents.map((c) => (
                    <tr key={c.symbol} className="border-b border-line/70 last:border-0 hover:bg-surface-2">
                      <td className="px-3 py-2">
                        <Link
                          href={`/stocks?symbol=${encodeURIComponent(c.symbol)}`}
                          className="focus-ring rounded text-[12px] font-medium text-ink hover:text-brand hover:underline"
                        >
                          {c.symbol}
                        </Link>
                        <div className="max-w-[210px] truncate text-[10.5px] text-subtle">{c.company_name}</div>
                      </td>
                      <td className={TD_R}>{fmtNum(c.close, 2)}</td>
                      <td className={cn(TD_R, "font-medium", signedTone(c.ret_1d))}>{fmtPct(c.ret_1d)}</td>
                      <td className={cn(TD_R, signedTone(c.ret_1m))}>{fmtPct(c.ret_1m)}</td>
                      <td className={TD_R}>{c.rsi_14 === null ? "—" : fmtNum(c.rsi_14, 1)}</td>
                      <td className={cn(TD_R, signedTone(c.pct_from_52wh))}>{fmtPct(c.pct_from_52wh)}</td>
                      <td className={TD_R}>
                        {c.at20_cr === null ? "—" : `₹${fmtNum(c.at20_cr, 1)} cr`}
                      </td>
                      <td className="px-3 py-2 text-[11px] text-muted">{c.stage ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {displayedConstituents.length < constituents.length && (
              <p className="mt-2 text-[10.5px] text-subtle">
                Showing the top {displayedConstituents.length} of {constituents.length} mapped members by 20-day average
                turnover. Use the Screener or search a stock to see others.
              </p>
            )}
          </div>
        )}
      </Panel>

      {/* Upcoming corporate events */}
      {upcomingEvents.length > 0 && (
        <Panel>
          <PanelHeader
            eyebrow="Sourced · corporate_events"
            title="Upcoming events for mapped members"
            right={<Badge tone="neutral">{upcomingEvents.length} upcoming</Badge>}
          />
          <ul className="divide-y divide-line/70 px-4 sm:px-5">
            {upcomingEvents.map((e, i) => (
              <li key={`${e.symbol}-${e.event_date}-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[12px]">
                <div className="flex items-center gap-2">
                  <span className="w-[86px] shrink-0 tabular-nums text-muted">{fmtDateIN(e.event_date)}</span>
                  <Link
                    href={`/stocks?symbol=${encodeURIComponent(e.symbol)}`}
                    className="focus-ring rounded font-medium text-ink hover:text-brand hover:underline"
                  >
                    {e.symbol}
                  </Link>
                  <span className="text-muted">{e.title ?? e.event_type}</span>
                </div>
                <Badge tone="info">{e.event_type}</Badge>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Callout tone="neutral" title="How this sector page is built">
        <ul className="list-disc space-y-1 pl-4">
          <li>
            <span className="font-medium text-ink">Sector composite (Calculated · sector_v1.0):</span> equal-weight
            chain of mapped member returns vs the chosen Nifty benchmark. The official Nifty sectoral proxy, where
            linked, is a separate cap-weighted index shown for reference only.
          </li>
          <li>
            <span className="font-medium text-ink">Freshness:</span> sector metrics are {sectorStatus ?? "unavailable"};
            index valuations are {indexStatus ?? "unavailable"}. Values reflect the last stored EOD sessions and are
            not intraday.
          </li>
          <li>
            <span className="font-medium text-ink">Coverage limits:</span> quarterly fundamentals and top results cover
            only companies with stored financial results (coverage is partial); mapped members are active NSE
            mainboard stocks carrying this NSE industry label. No data is estimated or back-filled.
          </li>
        </ul>
      </Callout>
    </div>
  );
}
