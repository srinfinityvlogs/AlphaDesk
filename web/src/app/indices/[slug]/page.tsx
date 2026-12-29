import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { configuredDbStatus } from "@/lib/db";
import { getFreshnessMap, getIndexDetail } from "@/lib/queries";
import { ordinal, peBand, sectorDetailHref } from "@/lib/sectors";
import { cn, fmtDateIN, fmtNum, fmtPct } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { Callout, DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { StatTile } from "@/components/ui/StatTile";
import { IndexPeChartLazy } from "@/components/charts/IndexPeChartLazy";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Index Detail" };

const CATEGORY_LABEL: Record<string, string> = {
  BROAD: "Broad market",
  SECTORAL: "Sectoral",
  THEMATIC: "Thematic",
  STRATEGY: "Strategy",
  OTHER: "Other",
};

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

/** Linear-interpolated quantile of an ascending-sorted array. */
function quantile(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

const BAND_ROWS: Array<{ key: string; label: string; rule: string }> = [
  { key: "CHEAP", label: "Cheap", rule: "≤ 20th percentile" },
  { key: "BELOW_USUAL", label: "Below usual", rule: "20th–40th" },
  { key: "USUAL", label: "Usual", rule: "40th–60th" },
  { key: "ABOVE_USUAL", label: "Above usual", rule: "60th–80th" },
  { key: "EXPENSIVE", label: "Expensive", rule: "> 80th" },
];

export default async function IndexDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const db = configuredDbStatus();
  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Index Detail · index_val_v1.0"
          title="Index detail"
          description="NSE index level, valuation history, 7-year P/E band and returns."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  const [detail, freshness] = await Promise.all([getIndexDetail(slug), getFreshnessMap()]);
  if (!detail) notFound();

  const dailyStatus = freshness.index_daily?.status ?? null;
  const historyStatus = freshness.index_history?.status ?? null;
  const valArchiveStatus = freshness.index_valuations?.status ?? null;

  const latest = detail.latest;
  const valuation = detail.valuation;
  const stats = detail.stats;
  const band = peBand(valuation?.pe_percentile ?? null, valuation?.pe_history_n ?? 0);

  const peValues = detail.history
    .map((h) => h.pe)
    .filter((v): v is number => v !== null && Number.isFinite(v))
    .sort((a, b) => a - b);
  const thr20 = quantile(peValues, 0.2);
  const thr40 = quantile(peValues, 0.4);
  const thr50 = quantile(peValues, 0.5);
  const thr60 = quantile(peValues, 0.6);
  const thr80 = quantile(peValues, 0.8);

  const categoryLabel = CATEGORY_LABEL[detail.category] ?? detail.category;
  const displayedConstituents = detail.constituents.slice(0, 100);

  return (
    <>
      <PageHeader
        eyebrow={`Index detail · ${categoryLabel}${detail.isPrimaryBenchmark ? " · primary benchmark" : ""} · index_val_v1.0`}
        title={detail.name}
        description={
          <>
            <span className="font-mono text-[12px] text-muted">{detail.symbol}</span>
            {latest ? (
              <>
                {" "}
                · latest stored close{" "}
                <span className="font-medium text-ink">{fmtNum(latest.close, 2)}</span> as of{" "}
                {fmtDateIN(latest.trade_date)}{" "}
                <span className={signedTone(latest.pct_change)}>{fmtPct(latest.pct_change)}</span> (1 day).
              </>
            ) : (
              " · no stored index level yet."
            )}{" "}
            Levels, P/E, P/B and dividend yield are sourced from NSE public files; returns and the
            trailing 7-year P/E percentile band are calculated from stored history.
          </>
        }
        right={
          <>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Snapshot</span>
              <FreshnessBadge status={dailyStatus} />
              <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">History</span>
              <FreshnessBadge status={historyStatus} />
              <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Val. archive</span>
              <FreshnessBadge status={valArchiveStatus} />
            </div>
            <Link
              href="/sectors?tab=indices"
              className="focus-ring inline-flex items-center gap-1.5 rounded text-[11.5px] font-medium text-muted underline-offset-2 hover:text-ink hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
              All indices
            </Link>
          </>
        }
      />

      <div className="space-y-5">
        {/* Level & returns */}
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <StatTile
            label="Level"
            value={latest ? fmtNum(latest.close, 2) : "—"}
            tone="brand"
            sub={
              latest
                ? `${fmtPct(latest.pct_change)} · ${fmtDateIN(latest.trade_date)}`
                : "No stored close"
            }
            hint="Latest stored index close from NSE / Nifty Indices history."
          />
          <StatTile
            label="1Y return"
            value={fmtPct(stats.ret_1y)}
            tone={stats.ret_1y === null ? "neutral" : stats.ret_1y >= 0 ? "pos" : "neg"}
            sub="Absolute price return over about one year"
            hint="Calculated from stored closes near one year ago; dividends excluded."
          />
          <StatTile
            label="3Y CAGR"
            value={fmtPct(stats.ret_3y)}
            tone={stats.ret_3y === null ? "neutral" : stats.ret_3y >= 0 ? "pos" : "neg"}
            sub="Annualised price return over about three years"
            hint="Calculated from stored closes near three years ago; dividends excluded."
          />
          <StatTile
            label="5Y CAGR"
            value={fmtPct(stats.ret_5y)}
            tone={stats.ret_5y === null ? "neutral" : stats.ret_5y >= 0 ? "pos" : "neg"}
            sub="Annualised price return over about five years"
            hint="Calculated from stored closes near five years ago; dividends excluded."
          />
        </div>

        {/* Valuation snapshot */}
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <StatTile
            label="P/E"
            value={valuation?.pe_ratio === null || valuation === null ? "—" : fmtNum(valuation.pe_ratio, 2)}
            tone="info"
            sub={
              valuation
                ? `as of ${fmtDateIN(valuation.date)}${valuation.pe_percentile !== null && valuation.pe_history_n >= 104 ? ` · ${ordinal(valuation.pe_percentile)} percentile` : ""}`
                : "No valuation stored"
            }
            hint="Sourced P/E ratio from the latest NSE ind_close_all valuation snapshot."
          />
          <StatTile
            label="7Y P/E band"
            value={valuation?.pe_percentile !== null && valuation?.pe_percentile !== undefined && valuation.pe_history_n >= 104 ? `${ordinal(valuation.pe_percentile)} pct` : "—"}
            tone={band.key === "INSUFFICIENT" ? "neutral" : band.tone}
            sub={`${band.label}${valuation ? ` · n=${fmtNum(valuation.pe_history_n, 0)} weekly samples` : ""}`}
            hint={band.hint}
          />
          <StatTile
            label="P/B"
            value={valuation?.pb_ratio === null || valuation === null ? "—" : fmtNum(valuation.pb_ratio, 2)}
            tone="info"
            sub={valuation ? `as of ${fmtDateIN(valuation.date)}` : "No valuation stored"}
            hint="Sourced price-to-book ratio from the latest NSE ind_close_all valuation snapshot."
          />
          <StatTile
            label="Dividend yield"
            value={valuation?.div_yield === null || valuation === undefined || valuation === null ? "—" : `${fmtNum(valuation.div_yield, 2)}%`}
            tone="info"
            sub={valuation ? `as of ${fmtDateIN(valuation.date)}` : "No valuation stored"}
            hint="Sourced dividend yield in percent from the latest NSE ind_close_all valuation snapshot."
          />
        </div>

        {/* Range & history */}
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <StatTile
            label="52W closing high"
            value={fmtNum(stats.high52, 2)}
            sub={`${fmtPct(stats.pctBelowHigh52)} from the high`}
            hint="Highest stored daily close in the last year."
          />
          <StatTile
            label="52W closing low"
            value={fmtNum(stats.low52, 2)}
            sub="Lowest stored daily close in the last year"
            hint="Lowest stored daily close in the last year."
          />
          <StatTile
            label="From 52W high"
            value={fmtPct(stats.pctBelowHigh52)}
            tone={stats.pctBelowHigh52 === null ? "neutral" : stats.pctBelowHigh52 <= -10 ? "neg" : "neutral"}
            sub="Latest close vs 52-week closing high"
          />
          <StatTile
            label="Stored sessions"
            value={fmtNum(stats.sessions, 0)}
            sub={`Daily closes since ${fmtDateIN(stats.firstDate)}`}
            hint="Number of daily index rows stored for this index."
          />
        </div>

        {/* P/E history & band */}
        <Panel>
          <PanelHeader
            eyebrow="Sourced P/E & P/B · Calculated band · index_val_v1.0"
            title="7-year P/E history & valuation band"
            subtitle={
              <>
                Weekly P/E samples from the public NSE <code className="rounded bg-surface-muted px-1">ind_close_all</code>{" "}
                archive. The darkest line is P/E; dashed lines mark the 20th (cheap side), 50th and 80th
                (expensive side) percentile of the stored samples.
              </>
            }
            right={
              <>
                <Badge tone={band.tone}>{band.label}</Badge>
                <FreshnessBadge status={valArchiveStatus} />
              </>
            }
          />
          <div className="grid gap-5 px-4 py-4 sm:px-5 xl:grid-cols-[minmax(0,1fr)_270px]">
            <div>
              {detail.history.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-[12px] text-muted">
                  No weekly valuation history is stored for this index yet. Run{" "}
                  <code className="rounded bg-surface-muted px-1">alphadesk backfill-index-valuations --years 7</code>{" "}
                  to load it; no percentile is estimated until then.
                </div>
              ) : (
                <>
                  <IndexPeChartLazy points={detail.history} p20={thr20} p50={thr50} p80={thr80} height={300} />
                  <p className="mt-2 text-[10.5px] leading-relaxed text-subtle">
                    Weekly samples (one per week, holiday weeks use the last available session):{" "}
                    {fmtNum(peValues.length, 0)} P/E readings
                    {detail.history[0]?.d ? ` from ${fmtDateIN(detail.history[0].d)} to ${fmtDateIN(detail.history[detail.history.length - 1]?.d)}` : ""}.
                    Sample count here includes all stored history; the percentile in the band uses the trailing 7 years
                    up to the latest valuation date.
                  </p>
                </>
              )}
            </div>
            <aside className="space-y-3">
              <div className="rounded-xl border border-line bg-surface-2/60 p-3.5">
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Latest valuation
                </div>
                {valuation ? (
                  <dl className="mt-2 space-y-1.5 text-[12px]">
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-muted">Valuation date</dt>
                      <dd className="tabular-nums text-ink">{fmtDateIN(valuation.date)}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-muted">P/E</dt>
                      <dd className="tabular-nums font-medium text-ink">{fmtNum(valuation.pe_ratio, 2)}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-muted">7Y percentile</dt>
                      <dd className="tabular-nums font-medium text-ink">
                        {valuation.pe_percentile === null ? "—" : `${fmtNum(valuation.pe_percentile, 1)}th`}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-muted">Samples in window</dt>
                      <dd className="tabular-nums text-ink">{fmtNum(valuation.pe_history_n, 0)}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-muted">Sample start</dt>
                      <dd className="tabular-nums text-ink">{fmtDateIN(valuation.pe_history_first)}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t border-line pt-1.5">
                      <dt className="text-muted">Reading</dt>
                      <dd>
                        <Badge tone={band.tone}>{band.label}</Badge>
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-2 text-[12px] text-muted">
                    No P/E, P/B or dividend-yield snapshot is stored for this index yet, so no band can be
                    shown.
                  </p>
                )}
              </div>

              {peValues.length >= 104 && (
                <div className="rounded-xl border border-line bg-surface-2/60 p-3.5">
                  <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                    Band thresholds (P/E)
                  </div>
                  <ul className="mt-2 space-y-1">
                    {BAND_ROWS.map((row) => {
                      const active = band.key === row.key;
                      return (
                        <li
                          key={row.key}
                          className={cn(
                            "flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[11.5px]",
                            active ? "bg-surface font-medium text-ink" : "text-muted",
                          )}
                        >
                          <span>
                            {row.label} <span className="text-[10px] text-subtle">({row.rule})</span>
                          </span>
                          <span className="tabular-nums">
                            {row.key === "CHEAP" && thr20 !== null ? `≤ ${fmtNum(thr20, 1)}` : null}
                            {row.key === "BELOW_USUAL" && thr20 !== null && thr40 !== null ? `${fmtNum(thr20, 1)}–${fmtNum(thr40, 1)}` : null}
                            {row.key === "USUAL" && thr40 !== null && thr60 !== null ? `${fmtNum(thr40, 1)}–${fmtNum(thr60, 1)}` : null}
                            {row.key === "ABOVE_USUAL" && thr60 !== null && thr80 !== null ? `${fmtNum(thr60, 1)}–${fmtNum(thr80, 1)}` : null}
                            {row.key === "EXPENSIVE" && thr80 !== null ? `> ${fmtNum(thr80, 1)}` : null}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-2 text-[10px] leading-relaxed text-subtle">
                    Thresholds are percentiles of all stored weekly P/E samples for this index ({fmtNum(peValues.length, 0)}).
                  </p>
                </div>
              )}
            </aside>
          </div>
        </Panel>

        {/* Linked sectors */}
        {detail.linkedSectors.length > 0 && (
          <Panel>
            <PanelHeader
              eyebrow="Sector link"
              title="Stock sectors mapped to this index"
              subtitle="AlphaDesk's equal-weight stock-sector composites linked to this official Nifty sectoral index."
            />
            <div className="flex flex-wrap gap-2 px-4 py-4 sm:px-5">
              {detail.linkedSectors.map((s) => (
                <Link
                  key={s.code}
                  href={sectorDetailHref(s.name)}
                  className="focus-ring inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:border-brand/40 hover:text-brand"
                >
                  {s.name}
                  <ExternalLink className="h-3 w-3" aria-hidden />
                </Link>
              ))}
            </div>
          </Panel>
        )}

        {/* Constituents */}
        <Panel>
          <PanelHeader
            eyebrow="Sourced membership · Calculated indicators"
            title={`Constituents — ${detail.name}`}
            subtitle={
              detail.constituents.length > 0
                ? `${detail.constituents.length} active constituent${detail.constituents.length === 1 ? "" : "s"} stored${displayedConstituents.length < detail.constituents.length ? `; showing the top ${displayedConstituents.length} by 20-day average turnover` : ", ordered by 20-day average turnover"}.`
                : "Constituent lists are stored only for broad market indices loaded from NSE constituent files."
            }
            right={<Badge tone="neutral">{detail.constituents.length} stored</Badge>}
          />
          {detail.constituents.length === 0 ? (
            <div className="px-4 py-5 sm:px-5">
              <EmptyState
                title="No stored constituent list for this index"
                message={
                  <>
                    AlphaDesk currently stores constituents only for the broad market indices (Nifty 50,
                    Nifty 100, Nifty Midcap 150, Nifty Smallcap 250, Nifty 500 and Nifty Total Market). No
                    member list is shown here rather than guessing weights or membership.
                  </>
                }
              />
            </div>
          ) : (
            <div className="px-4 py-4 sm:px-5">
              <div className="thin-scroll overflow-x-auto rounded-xl border border-line">
                <table className="w-full min-w-[900px] border-collapse">
                  <thead className="bg-surface-2">
                    <tr className="border-b border-line">
                      <th className={TH}>Stock</th>
                      <th className={TH}>Sector</th>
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
                          <div className="max-w-[200px] truncate text-[10.5px] text-subtle">{c.company_name}</div>
                        </td>
                        <td className="max-w-[140px] truncate px-3 py-2 text-[11.5px] text-muted">
                          {c.sector_name ?? "—"}
                        </td>
                        <td className={TD_R}>{fmtNum(c.close, 2)}</td>
                        <td className={cn(TD_R, "font-medium", signedTone(c.ret_1d))}>{fmtPct(c.ret_1d)}</td>
                        <td className={cn(TD_R, signedTone(c.ret_1m))}>{fmtPct(c.ret_1m)}</td>
                        <td className={TD_R}>{c.rsi_14 === null ? "—" : fmtNum(c.rsi_14, 1)}</td>
                        <td className={cn(TD_R, signedTone(c.pct_from_52wh))}>{fmtPct(c.pct_from_52wh)}</td>
                        <td className={TD_R}>{c.at20_cr === null ? "—" : `₹${fmtNum(c.at20_cr, 1)} cr`}</td>
                        <td className="px-3 py-2 text-[11px] text-muted">{c.stage ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {displayedConstituents.length < detail.constituents.length && (
                <p className="mt-2 text-[10.5px] text-subtle">
                  Showing the top {displayedConstituents.length} of {detail.constituents.length} stored constituents
                  by 20-day average turnover.
                </p>
              )}
            </div>
          )}
        </Panel>

        <Callout tone="neutral" title="How this index page is built">
          <ul className="list-disc space-y-1 pl-4">
            <li>
              <span className="font-medium text-ink">Sourced vs calculated.</span> Latest levels, P/E, P/B and
              dividend yield are sourced from NSE <code className="rounded bg-surface-muted px-1">ind_close_all</code>{" "}
              snapshots; long daily history comes from the official Nifty Indices portal (OHLC only, no
              valuation). Returns, range stats and the 7-year P/E percentile are calculated from those stored
              series.
            </li>
            <li>
              <span className="font-medium text-ink">7-year P/E band (index_val_v1.0).</span> Weekly samples come
              from the public NSE archive via <code className="rounded bg-surface-muted px-1">alphadesk backfill-index-valuations</code>.
              Percentile = share of the index&apos;s own trailing-7-year weekly P/E samples below its latest P/E
              (ties count 0.5). Cheap ≤20, Below usual 20–40, Usual 40–60, Above usual 60–80, Expensive &gt;80. A
              band needs at least 104 weekly samples (about 2 years); otherwise it stays blank. It measures
              relative richness against the index&apos;s own history, not expected return.
            </li>
            <li>
              <span className="font-medium text-ink">Returns are price returns.</span> 1Y is the change in the
              index level over about 365 days; 3Y and 5Y are annualised (CAGR). Dividends are not included.
            </li>
            <li>
              <span className="font-medium text-ink">Coverage limits.</span>{" "}
              {detail.constituents.length > 0
                ? "Constituent membership is sourced from stored NSE index constituent files; weights are not stored."
                : "No constituent list is stored for this index, so none is shown."}{" "}
              Valuation history depends on the weekly archive run; missing periods are left blank, never filled.
            </li>
          </ul>
        </Callout>
      </div>
    </>
  );
}
