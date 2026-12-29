import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, BarChart3, BookOpen, LineChart } from "lucide-react";
import { configuredDbStatus, type DbCheckResult } from "@/lib/db";
import { getFreshnessMap, type FreshnessRow, type StockSnapshot } from "@/lib/queries";
import { getWatchlistSymbolSet } from "@/lib/watchlist-server";
import {
  getStockDetail,
  getTopLiquidStocks,
  type SectorContextRow,
  type StockDetailPayload,
  type StockFinancialRow,
  type ShareholdingRow,
  type StockPeerRow,
} from "@/lib/stocks-server";
import { SETUP_NAMES, setupTone, TURN_FLAG_LABEL, VERDICT_RULE, VERDICT_TONE, earningsVerdict } from "@/lib/stocks";
import { cn, fmtDateIN, fmtInt, fmtIstStamp, fmtNum, fmtPct, fmtPp } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import type { BadgeTone } from "@/lib/ui";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { StatTile } from "@/components/ui/StatTile";
import { Callout, DbDisconnected } from "@/components/ui/StateViews";
import { PriceChart } from "@/components/stocks/PriceChart";
import { SymbolPicker } from "@/components/stocks/SymbolPicker";
import { WatchlistToggle } from "@/components/watchlist/WatchlistToggle";
import { StockAlertButton } from "@/components/alerts/StockAlertButton";
import { CapBadge, SetupBadges, StageBadge } from "@/components/screeners/ScreenerResults";

export const dynamic = "force-dynamic";

export const metadata = { title: "Stocks" };

type SP = Record<string, string | string[] | undefined>;

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

function toneText(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  return Number(v) > 0 ? "text-pos" : Number(v) < 0 ? "text-neg" : "text-muted";
}

const QUADRANT_TONE: Record<string, BadgeTone> = {
  Leading: "pos",
  Weakening: "warn",
  Lagging: "neg",
  Improving: "info",
};

function HeaderChrome({
  db,
  children,
}: {
  db: DbCheckResult;
  children?: React.ReactNode;
}) {
  return (
    <>
      <PageHeader
        eyebrow="Stock Intelligence · ind_v1.1"
        title="One stock, read end to end."
        description="Candlesticks with moving averages, the full indicator set, daily and weekly swing setups, sector context, stored quarterly results and sector peers — every number Sourced or Calculated from NSE end-of-day data."
      />
      {!db.connected && <DbDisconnected db={db} />}
      {children}
    </>
  );
}

/* --------------------------------------------------------------------------------------- */
/* Landing: pick a stock                                                                    */
/* --------------------------------------------------------------------------------------- */

async function Landing({ db }: { db: DbCheckResult }) {
  if (!db.connected) {
    return (
      <HeaderChrome db={db}>
        <div />
      </HeaderChrome>
    );
  }
  const top = await getTopLiquidStocks(24).catch((err: unknown): Error => (err instanceof Error ? err : new Error(String(err))));
  if (top instanceof Error) {
    return (
      <HeaderChrome db={{ configured: true, connected: false, error: top.message }}>
        <div />
      </HeaderChrome>
    );
  }
  return (
    <>
      <PageHeader
        eyebrow="Stock Intelligence · ind_v1.1"
        title="One stock, read end to end."
        description="Search any listed stock, or start from one of the most liquid names below. The detail page shows a candlestick chart with 20/50/200-day moving averages, the full indicator panel, swing setups, sector context, quarterly results and sector peers."
      />
      <Panel className="mb-6">
        <div className="px-5 py-7 text-center sm:px-8">
          <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-brand-soft text-brand">
            <LineChart className="h-5 w-5" aria-hidden />
          </div>
          <h2 className="text-[15px] font-semibold tracking-tight text-ink">Search a stock</h2>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
            Symbol or company name — the lookup searches the stored NSE equity master (both active
            and inactive scrips).
          </p>
          <div className="mx-auto mt-4 flex max-w-xl justify-center">
            <SymbolPicker />
          </div>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title="Start with a liquid stock"
          subtitle="The 24 most liquid active mainboard scrips by 20-session median turnover (AT20)."
          right={<Badge tone="neutral">{top.length} shown</Badge>}
        />
        {top.length === 0 ? (
          <div className="px-5 py-6 text-xs text-muted">
            No priced stocks are stored yet. Run the daily EOD pipeline and recompute first.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-px bg-line sm:grid-cols-2 lg:grid-cols-3">
            {top.map((s) => (
              <Link
                key={s.symbol}
                href={`/stocks?symbol=${encodeURIComponent(s.symbol)}`}
                className="focus-ring group flex items-center justify-between gap-3 bg-surface px-4 py-3 transition-colors hover:bg-surface-2"
              >
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold text-ink group-hover:text-brand">{s.symbol}</span>
                  <span className="block truncate text-[11px] text-muted">{s.company_name}</span>
                  <span className="block truncate text-[10.5px] text-subtle">{s.sector_name ?? "Sector not mapped"}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-[13px] font-semibold tabular-nums text-ink">₹{fmtNum(s.close, 2)}</span>
                  <span className={cn("block text-[11px] font-medium tabular-nums", toneText(s.ret_1d))}>
                    {fmtPct(s.ret_1d, 2)}
                  </span>
                  <span className="block text-[10px] text-subtle">
                    AT20 ₹{fmtNum(s.at20_cr, 1)} Cr
                  </span>
                </span>
              </Link>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}

/* --------------------------------------------------------------------------------------- */
/* Not found                                                                                */
/* --------------------------------------------------------------------------------------- */

function NotFound({ symbol }: { symbol: string }) {
  return (
    <>
      <PageHeader
        eyebrow="Stock Intelligence · ind_v1.1"
        title="Stock not found."
        description={`No row in the NSE equity master matches the symbol “${symbol}”. Check the spelling or search below.`}
      />
      <Panel className="mb-5">
        <div className="px-5 py-8 text-center">
          <div className="mx-auto flex max-w-xl justify-center">
            <SymbolPicker autoFocus placeholder="Search by symbol or company name…" />
          </div>
          <p className="mt-4 text-xs text-muted">
            Or browse{" "}
            <Link href="/screeners" className="font-medium text-brand underline decoration-brand/30 underline-offset-2">
              the screeners
            </Link>{" "}
            and{" "}
            <Link href="/earnings" className="font-medium text-brand underline decoration-brand/30 underline-offset-2">
              earnings
            </Link>
            .
          </p>
        </div>
      </Panel>
    </>
  );
}

/* --------------------------------------------------------------------------------------- */
/* Detail sections                                                                          */
/* --------------------------------------------------------------------------------------- */

function maDistance(adjClose: number | null, ma: number | null | undefined): string {
  if (adjClose === null || ma === null || ma === undefined || !Number.isFinite(Number(ma)) || Number(ma) <= 0) return "—";
  const v = (adjClose / Number(ma) - 1) * 100;
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
}

function IndicatorPanel({
  snapshot,
  fresh,
}: {
  snapshot: StockSnapshot;
  fresh: FreshnessRow | null;
}) {
  const adjClose = snapshot.close !== null && snapshot.adj_factor !== null
    ? Number(snapshot.close) * Number(snapshot.adj_factor ?? 1)
    : null;

  const mas: Array<{ label: string; value: number | null }> = [
    { label: "10 DMA", value: snapshot.sma_10 },
    { label: "10 EMA", value: snapshot.ema_10 },
    { label: "20 EMA", value: snapshot.ema_20 },
    { label: "21 EMA", value: snapshot.ema_21 },
    { label: "50 DMA", value: snapshot.sma_50 },
    { label: "200 DMA", value: snapshot.sma_200 },
  ];

  const returns: Array<{ label: string; key: string; value: number | null }> = [
    { label: "1D", key: "ret_1d", value: snapshot.ret_1d },
    { label: "1W", key: "ret_1w", value: snapshot.ret_1w },
    { label: "1M", key: "ret_1m", value: snapshot.ret_1m },
    { label: "3M", key: "ret_3m", value: snapshot.ret_3m },
    { label: "6M", key: "ret_6m", value: snapshot.ret_6m },
    { label: "1Y", key: "ret_12m", value: snapshot.ret_12m },
    { label: "10D", key: "ret_10d", value: snapshot.ret_10d },
    { label: "Gap", key: "gap_pct", value: snapshot.gap_pct },
  ];

  const ranges: Array<{ label: string; value: number | null }> = [
    { label: "10D range", value: snapshot.range_10d_pct },
    { label: "30D range", value: snapshot.range_30d_pct },
    { label: "60D range", value: snapshot.range_60d_pct },
  ];

  return (
    <Panel>
      <PanelHeader
        eyebrow="Calculated · ind_v1.1"
        title="Technical panel"
        subtitle={
          <>
            Indicators for session{" "}
            <span className="font-medium text-ink">
              {snapshot.indicator_date ? fmtDateIN(snapshot.indicator_date) : "—"}
            </span>
            . Moving-average distance compares the split/bonus-adjusted close with each average.
          </>
        }
        right={
          <div className="flex items-center gap-2">
            <FreshnessBadge status={fresh?.status} />
            <span className="text-[10.5px] text-subtle">{snapshot.indicator_formula_version ?? "ind_v1.1"}</span>
          </div>
        }
      />

      <div className="space-y-4 px-5 py-4">
        {/* Setups */}
        <div>
          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
            Swing setups (latest session)
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {snapshot.setup_flags && snapshot.setup_flags.length > 0 ? (
              snapshot.setup_flags.map((f) => (
                <Badge key={f} tone={setupTone(f)}>
                  {f}
                </Badge>
              ))
            ) : (
              <span className="text-[11.5px] text-subtle">No daily setup holds on the latest session</span>
            )}
          </div>
          <div className="mt-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
            Weekly setups (current Friday-anchored week, partial week included)
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {snapshot.weekly_setup_flags && snapshot.weekly_setup_flags.length > 0 ? (
              snapshot.weekly_setup_flags.map((f) => (
                <Badge key={f} tone={setupTone(f)}>
                  {f}
                </Badge>
              ))
            ) : (
              <span className="text-[11.5px] text-subtle">No weekly setup on the current week</span>
            )}
            {snapshot.is_weekly_inside === true && (
              <Badge tone="plum" title="This week's high ≤ prior week's high and low ≥ prior week's low">
                Weekly inside bar
              </Badge>
            )}
          </div>
          <p className="mt-2 text-[10.5px] leading-relaxed text-subtle">
            Rules are printed under{" "}
            <Link href="/screeners?view=swing" className="text-muted underline decoration-line underline-offset-2 hover:text-ink">
              Swing setups
            </Link>
            . All {SETUP_NAMES.length} named setups are deterministic and evaluated on adjusted prices.
          </p>
        </div>

        {/* Moving averages */}
        <div className="border-t border-line pt-3.5">
          <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
            Moving averages (adjusted scale)
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-3">
            {mas.map((m) => (
              <div key={m.label} className="flex items-baseline justify-between gap-2 text-[12px]">
                <span className="text-muted">{m.label}</span>
                <span className="tabular-nums">
                  <span className="font-medium text-ink">{fmtNum(m.value, 2)}</span>{" "}
                  <span className={cn("text-[11px]", toneText(m.value !== null ? (adjClose ?? 0) / Number(m.value) - 1 : null))}>
                    {maDistance(adjClose, m.value)}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Returns */}
        <div className="border-t border-line pt-3.5">
          <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
            Returns & gap
          </div>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
            {returns.map((r) => (
              <div key={r.key} className="rounded-lg border border-line bg-surface-2 px-2 py-1.5">
                <div className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-subtle">{r.label}</div>
                <div className={cn("text-[12.5px] font-semibold tabular-nums", toneText(r.value))}>{fmtPct(r.value, 1)}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Ranges + highs */}
        <div className="border-t border-line pt-3.5">
          <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            <div>
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                Tightness (rolling high–low range ÷ mean close)
              </div>
              <div className="space-y-1.5">
                {ranges.map((r) => (
                  <div key={r.label} className="flex items-baseline justify-between gap-2 text-[12px]">
                    <span className="text-muted">{r.label}</span>
                    <span className="font-medium tabular-nums text-ink">
                      {r.value !== null ? `${fmtNum(r.value, 1)}%` : "—"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                Highs & volume
              </div>
              <div className="space-y-1.5 text-[12px]">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-muted">New 3M / 52W high today</span>
                  <span className="inline-flex gap-1">
                    {(
                      [
                        ["3M", snapshot.is_nh_3m],
                        ["52W", snapshot.is_nh_52w],
                      ] as const
                    ).map(([k, v]) => (
                      <Badge key={k} tone={v ? "pos" : "neutral"}>
                        {k} {v ? "yes" : "no"}
                      </Badge>
                    ))}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-muted">Volume vs prior 20-session avg</span>
                  <span className="font-medium tabular-nums text-ink">
                    {snapshot.vol_ratio_20 !== null ? `${fmtNum(snapshot.vol_ratio_20, 2)}×` : "—"}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-muted">Today&apos;s volume</span>
                  <span className="font-medium tabular-nums text-ink">{fmtInt(snapshot.volume)}</span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-muted">Delivery quantity / % of traded</span>
                  <span className="font-medium tabular-nums text-ink">
                    {fmtInt(snapshot.delivery_qty)}
                    {snapshot.delivery_pct !== null ? ` · ${fmtNum(snapshot.delivery_pct, 1)}%` : ""}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Panel>
  );
}

function SectorContext({ sector }: { sector: SectorContextRow | null }) {
  if (!sector) {
    return (
      <Panel>
        <PanelHeader eyebrow="Sector context · sector_v1.0" title="Sector context" />
        <div className="px-5 py-5 text-xs leading-relaxed text-muted">
          This stock is not mapped to one of the 22 NSE industry sectors (the price-only sector map
          comes from Nifty Total Market index constituents), so no sector context is shown.
        </div>
      </Panel>
    );
  }
  return (
    <Panel>
      <PanelHeader
        eyebrow="Sector context · sector_v1.0"
        title={
          <Link href="/sectors" className="text-ink underline-offset-2 hover:text-brand hover:underline">
            {sector.name}
          </Link>
        }
        subtitle={`Sector read for ${fmtDateIN(sector.trade_date)} against the Nifty Total Market benchmark.`}
        right={<Badge tone={QUADRANT_TONE[sector.quadrant ?? ""] ?? "neutral"}>{sector.quadrant ?? "—"}</Badge>}
      />
      <dl className="grid grid-cols-2 gap-x-5 gap-y-3 px-5 py-4 text-[12px] sm:grid-cols-3">
        {(
          [
            ["Sector RS", fmtNum(sector.rs, 1)],
            ["Rank", sector.rank_pos !== null ? `#${sector.rank_pos} of ${sector.members ?? "—"}` : "—"],
            ["4-week return", fmtPct(sector.ret_4w, 1)],
            ["1-day return", fmtPct(sector.ret_1d, 2)],
            ["Above 50 DMA", sector.pct_above_50dma !== null ? `${fmtNum(sector.pct_above_50dma, 0)}%` : "—"],
            [
              "Advances / declines",
              sector.advances !== null && sector.declines !== null ? `${sector.advances} / ${sector.declines}` : "—",
            ],
          ] as const
        ).map(([k, v]) => (
          <div key={k}>
            <dt className="text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">{k}</dt>
            <dd className="mt-0.5 font-medium tabular-nums text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="border-t border-line px-5 py-3 text-[11px] text-muted">
        <Link href="/sectors" className="font-medium text-brand underline decoration-brand/30 underline-offset-2 hover:text-brand-strong">
          Open sector overview →
        </Link>
      </div>
    </Panel>
  );
}

const BASIS_LABEL: Record<string, string> = { CONSOLIDATED: "Consolidated", STANDALONE: "Standalone" };
const SOURCE_SHORT: Record<string, string> = {
  YAHOO_FINANCE_QUARTERLY: "Yahoo Finance",
  MANUAL_FINANCIALS_UPLOAD: "Manual upload",
};

function FinancialsTable({ rows, symbol }: { rows: StockFinancialRow[]; symbol: string }) {
  return (
    <Panel>
      <PanelHeader
        eyebrow="Financials · fund_v1.0"
        title="Quarterly results"
        subtitle="One row per quarter, preferring consolidated over standalone when both are stored. Blank cells mean the source did not supply that line — nothing is estimated."
        right={<Badge tone={rows.length > 0 ? "info" : "neutral"}>{rows.length > 0 ? `${rows.length} quarter${rows.length === 1 ? "" : "s"}` : "No rows yet"}</Badge>}
      />
      {rows.length === 0 ? (
        <div className="px-5 py-6 text-xs leading-relaxed text-muted">
          No quarterly results are stored for <span className="font-semibold text-ink">{symbol}</span> yet.
          Results come from the Yahoo Finance fallback (partial coverage) and your own CSV / Excel
          uploads via{" "}
          <code className="rounded bg-surface-muted px-1">alphadesk import-results &lt;file&gt;</code>.{" "}
          <Link href="/earnings" className="font-medium text-brand underline decoration-brand/30 underline-offset-2">
            See the earnings page →
          </Link>
        </div>
      ) : (
        <div className="thin-scroll overflow-x-auto">
          <table className="w-full min-w-[1020px] border-collapse">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Quarter</th>
                <th className={TH}>Basis · source</th>
                <th className={cn(TH, "text-right")}>Revenue (₹ Cr)</th>
                <th className={cn(TH, "text-right")}>Sales YoY</th>
                <th className={cn(TH, "text-right")}>OPM</th>
                <th className={cn(TH, "text-right")}>Net profit (₹ Cr)</th>
                <th className={cn(TH, "text-right")}>Profit YoY</th>
                <th className={cn(TH, "text-right")}>EPS</th>
                <th className={TH}>Verdict</th>
                <th className={TH}>Released</th>
                <th className={cn(TH, "text-right")}>Move</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const verdict = earningsVerdict({
                  net_profit_cr: r.net_profit_cr,
                  profit_yoy_pct: r.profit_yoy_pct,
                  profit_turn_flag: r.profit_turn_flag,
                });
                return (
                  <tr key={`${r.period_end}-${r.basis}`} className="border-b border-line/60 last:border-0">
                    <td className="px-3 py-2">
                      <div className="text-[12.5px] font-semibold text-ink">{r.fy_label || "—"}</div>
                      <div className="text-[10.5px] text-subtle">ended {fmtDateIN(r.period_end)}</div>
                    </td>
                    <td className="px-3 py-2 text-[11.5px] text-muted">
                      <div>{BASIS_LABEL[r.basis] ?? r.basis}</div>
                      <div className="text-[10px] text-subtle">{r.source_code ? (SOURCE_SHORT[r.source_code] ?? r.source_code) : "—"}</div>
                    </td>
                    <td className={cn(TD, "text-right font-medium")}>{fmtNum(r.revenue_cr, 0)}</td>
                    <td className={cn(TD, "text-right", toneText(r.sales_yoy_pct))}>{fmtPct(r.sales_yoy_pct, 1)}</td>
                    <td className={cn(TD, "text-right")}>{r.opm_pct !== null ? `${fmtNum(r.opm_pct, 1)}%` : "—"}</td>
                    <td className={cn(TD, "text-right font-medium", r.net_profit_cr !== null && r.net_profit_cr < 0 ? "text-neg" : "")}>
                      {fmtNum(r.net_profit_cr, 0)}
                    </td>
                    <td className={cn(TD, "text-right font-medium", r.profit_turn_flag ? "text-muted" : toneText(r.profit_yoy_pct))}>
                      {r.profit_turn_flag ? (TURN_FLAG_LABEL[r.profit_turn_flag] ?? r.profit_turn_flag) : fmtPct(r.profit_yoy_pct, 1)}
                    </td>
                    <td className={cn(TD, "text-right")}>{r.eps !== null ? `₹${fmtNum(r.eps, 2)}` : "—"}</td>
                    <td className="px-3 py-2">
                      {verdict ? (
                        <Badge tone={VERDICT_TONE[verdict]} title={VERDICT_RULE[verdict]}>
                          {verdict}
                        </Badge>
                      ) : (
                        <span className="text-[11px] text-subtle">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-[11.5px] text-ink">
                      {r.filed_at_ist ? (
                        <>
                          <div className="tabular-nums">{r.filed_at_ist}</div>
                          <div className="text-[10px] text-subtle">filed_at (IST)</div>
                        </>
                      ) : r.filed_date ? (
                        <>
                          <div className="tabular-nums">{r.filed_date}</div>
                          <div className="text-[10px] text-subtle">date only</div>
                        </>
                      ) : (
                        <span className="text-subtle">Not available</span>
                      )}
                    </td>
                    <td className={cn(TD, "text-right", toneText(r.post_move_pct))}>{fmtPct(r.post_move_pct, 2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}


function ShareholdingTable({ rows, symbol }: { rows: ShareholdingRow[]; symbol: string }) {
  const latest = rows[0] ?? null;
  const prev = rows[1] ?? null;
  const chg = (k: keyof ShareholdingRow) =>
    latest && prev && latest[k] !== null && prev[k] !== null
      ? Number(latest[k]) - Number(prev[k])
      : null;
  return (
    <Panel>
      <PanelHeader
        eyebrow="Shareholding pattern · quarterly"
        title="Who owns this stock"
        subtitle={
          latest
            ? `Latest quarter ${fmtDateIN(latest.period_end)} vs ${prev ? fmtDateIN(prev.period_end) : "—"} (change in percentage points). Screener aggregation of exchange filings; DII includes mutual funds, promoter pledge is not published by the source and stays blank.`
            : `No shareholding pattern stored for ${symbol} yet — run alphadesk sync-shareholding on the engine machine.`
        }
      />
      {latest && (
        <>
          <div className="grid grid-cols-2 gap-2.5 px-5 pb-4 sm:grid-cols-3 xl:grid-cols-6">
            {(
              [
                ["Promoter", "promoter_pct"],
                ["FII", "fii_pct"],
                ["DII (incl. MF)", "dii_pct"],
                ["Government", "government_pct"],
                ["Public", "public_pct"],
                ["Pledge", "pledge_pct"],
              ] as Array<[string, keyof ShareholdingRow]>
            ).map(([label, key]) => (
              <StatTile
                key={key}
                label={label}
                value={latest[key] !== null ? `${fmtNum(Number(latest[key]), 2)}%` : "—"}
                sub={chg(key) !== null ? `${fmtPp(chg(key), 2)} QoQ` : "no prior quarter"}
                tone={(chg(key) ?? 0) > 0 ? "pos" : (chg(key) ?? 0) < 0 ? "neg" : "neutral"}
              />
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left">
              <thead>
                <tr className="border-y border-line">
                  <th className={TH}>Quarter</th>
                  <th className={TH}>Promoter %</th>
                  <th className={TH}>FII %</th>
                  <th className={TH}>DII %</th>
                  <th className={TH}>Govt %</th>
                  <th className={TH}>Public %</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.period_end} className="border-b border-line/60">
                    <td className={TD}>{fmtDateIN(r.period_end)}</td>
                    <td className={TD}>{fmtNum(r.promoter_pct, 2)}</td>
                    <td className={TD}>{fmtNum(r.fii_pct, 2)}</td>
                    <td className={TD}>{fmtNum(r.dii_pct, 2)}</td>
                    <td className={TD}>{fmtNum(r.government_pct, 2)}</td>
                    <td className={TD}>{fmtNum(r.public_pct, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Panel>
  );
}

function PeersTable({ peers, symbol }: { peers: StockPeerRow[]; symbol: string }) {
  return (
    <Panel>
      <PanelHeader
        eyebrow="Sector peers"
        title="Strongest peers in the same sector"
        subtitle="Up to 8 sector peers ordered by relative-strength rank (latest session). Size is AMFI cap tier + 20-session turnover (no market-cap feed stored); P/E is close ÷ TTM EPS from stored results."
      />
      {peers.length === 0 ? (
        <div className="px-5 py-5 text-xs text-muted">
          No active mainboard peers are mapped to the same sector as {symbol}.
        </div>
      ) : (
        <div className="thin-scroll overflow-x-auto">
          <table className="w-full min-w-[1180px] border-collapse">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Stock</th>
                <th className={TH}>Cap tier</th>
                <th className={cn(TH, "text-right")}>Price</th>
                <th className={cn(TH, "text-right")}>1D</th>
                <th className={cn(TH, "text-right")}>1M</th>
                <th className={cn(TH, "text-right")}>3M</th>
                <th className={cn(TH, "text-right")}>12M</th>
                <th className={cn(TH, "text-right")}>RS</th>
                <th className={cn(TH, "text-right")}>P/E (TTM)</th>
                <th className={cn(TH, "text-right")}>OPM</th>
                <th className={cn(TH, "text-right")}>Sales YoY</th>
                <th className={cn(TH, "text-right")}>PAT YoY</th>
                <th className={cn(TH, "text-right")}>Turnover 20D</th>
                <th className={cn(TH, "text-right")}>% from 52W high</th>
                <th className={TH}>Stage</th>
              </tr>
            </thead>
            <tbody>
              {peers.map((p) => (
                <tr key={p.symbol} className="border-b border-line/60 last:border-0 hover:bg-surface-2">
                  <td className="px-3 py-2">
                    <Link
                      href={`/stocks?symbol=${encodeURIComponent(p.symbol)}`}
                      className="focus-ring rounded text-[12.5px] font-semibold text-ink underline-offset-2 hover:text-brand hover:underline"
                    >
                      {p.symbol}
                    </Link>
                    <div className="max-w-[220px] truncate text-[10.5px] text-muted">{p.company_name}</div>
                  </td>
                  <td className={cn(TD, "text-muted")}>{p.cap_tier ?? "—"}</td>
                  <td className={cn(TD, "text-right font-medium")}>₹{fmtNum(p.close, 2)}</td>
                  <td className={cn(TD, "text-right", toneText(p.ret_1d))}>{fmtPct(p.ret_1d, 2)}</td>
                  <td className={cn(TD, "text-right", toneText(p.ret_1m))}>{fmtPct(p.ret_1m, 1)}</td>
                  <td className={cn(TD, "text-right", toneText(p.ret_3m))}>{fmtPct(p.ret_3m, 1)}</td>
                  <td className={cn(TD, "text-right", toneText(p.ret_12m))}>{fmtPct(p.ret_12m, 1)}</td>
                  <td className={cn(TD, "text-right")}>{p.rs_rank !== null ? fmtNum(p.rs_rank, 1) : "—"}</td>
                  <td className={cn(TD, "text-right")}>{p.pe_ttm !== null ? fmtNum(p.pe_ttm, 1) : "—"}</td>
                  <td className={cn(TD, "text-right")}>{p.opm_pct !== null ? `${fmtNum(p.opm_pct, 1)}%` : "—"}</td>
                  <td className={cn(TD, "text-right", toneText(p.sales_yoy_pct))}>{fmtPct(p.sales_yoy_pct, 1)}</td>
                  <td className={cn(TD, "text-right", toneText(p.profit_yoy_pct))}>{fmtPct(p.profit_yoy_pct, 1)}</td>
                  <td className={cn(TD, "text-right")}>{p.at20_cr !== null ? `₹${fmtNum(p.at20_cr, 1)} Cr` : "—"}</td>
                  <td className={cn(TD, "text-right", toneText(p.pct_from_52wh))}>{fmtPct(p.pct_from_52wh, 1)}</td>
                  <td className="px-3 py-2">
                    <StageBadge stage={p.stage} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function StockDetail({
  detail,
  freshness,
  quoteFresh,
  inWatchlist,
}: {
  detail: StockDetailPayload;
  freshness: Record<string, FreshnessRow>;
  quoteFresh: FreshnessRow | null;
  inWatchlist: boolean;
}) {
  const s = detail.snapshot;
  const rawClose = s.close !== null ? Number(s.close) : null;
  const prevClose = s.prev_close !== null ? Number(s.prev_close) : null;
  const dayChange = rawClose !== null && prevClose !== null && prevClose > 0 ? (rawClose / prevClose - 1) * 100 : null;
  const freshDaily = quoteFresh;
  const freshFin = freshness.financial_results ?? null;

  return (
    <>
      <PageHeader
        eyebrow={`Stock Intelligence · ind_v1.1 · ${s.symbol}`}
        title={s.company_name}
        description={
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-ink">{s.symbol}</span>
            <span className="text-subtle">·</span>
            <Badge tone="neutral" title="NSE series code from the equity master">
              {s.series}
            </Badge>
            {s.is_active ? (
              <Badge tone="pos" dot>
                Active
              </Badge>
            ) : (
              <Badge tone="neutral">Inactive</Badge>
            )}
            {s.sector_name ? (
              <Link href="/sectors" className="focus-ring rounded text-[12.5px] font-medium text-brand underline decoration-brand/30 underline-offset-2 hover:text-brand-strong">
                {s.sector_name}
              </Link>
            ) : (
              <span className="text-[12.5px] text-subtle">Sector not mapped</span>
            )}
            <CapBadge tier={s.amfi_category} />
            {s.listing_date && (
              <span className="text-[11.5px] text-subtle">Listed {fmtDateIN(s.listing_date)}</span>
            )}
            <span className="text-[11.5px] text-subtle">· {s.isin ?? "ISIN not stored"}</span>
          </span>
        }
        right={
          <>
            <div className="flex items-baseline gap-2">
              <span className="text-[30px] font-semibold leading-none tracking-tight tabular-nums text-ink">
                ₹{fmtNum(rawClose, 2)}
              </span>
              {dayChange !== null && (
                <span className={cn("inline-flex items-center gap-0.5 text-[14px] font-semibold tabular-nums", dayChange > 0 ? "text-pos" : dayChange < 0 ? "text-neg" : "text-muted")}>
                  {dayChange > 0 && <ArrowUpRight className="h-4 w-4" aria-hidden />}
                  {dayChange < 0 && <ArrowDownRight className="h-4 w-4" aria-hidden />}
                  {fmtPct(dayChange, 2)}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <FreshnessBadge status={freshDaily?.status} />
              <span className="text-[11px] text-subtle">
                Raw close, session {s.trade_date ? fmtDateIN(s.trade_date) : "—"}
                {prevClose !== null ? ` · prev ₹${fmtNum(prevClose, 2)}` : ""}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <WatchlistToggle symbol={s.symbol} initialInList={inWatchlist} />
              <StockAlertButton symbol={s.symbol} />
              <Link
                href={`/journal?symbol=${encodeURIComponent(s.symbol)}&new=1`}
                className="focus-ring inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-muted transition-colors hover:border-brand/40 hover:text-ink"
                title={`Log a trade for ${s.symbol} in your personal journal`}
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden />
                Log a trade
              </Link>
            </div>
            <div className="mt-1 w-full max-w-xs">
              <SymbolPicker compact placeholder="Switch stock…" />
            </div>
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-8">
        <StatTile
          label="RS rank"
          value={s.rs_rank !== null ? fmtNum(s.rs_rank, 1) : "—"}
          sub="of 99 · higher = stronger"
          tone="brand"
        />
        <StatTile
          label="RSI-14"
          value={s.rsi_14 !== null ? fmtNum(s.rsi_14, 1) : "—"}
          sub={s.rsi_14 === null ? "needs 15 sessions" : Number(s.rsi_14) >= 70 ? "overbought zone" : Number(s.rsi_14) <= 30 ? "oversold zone" : "neutral zone"}
        />
        <StatTile label="Stage" value={<StageBadge stage={s.stage} />} sub={s.stage ? "5-stage trend" : "needs 200 sessions"} />
        <StatTile
          label="From 52W high"
          value={fmtPct(s.pct_from_52wh, 1)}
          sub="rolling 252-session high"
          tone={s.pct_from_52wh !== null && Number(s.pct_from_52wh) >= -5 ? "pos" : "neutral"}
        />
        <StatTile
          label="From loaded-history high"
          value={fmtPct(s.pct_from_ath, 1)}
          sub="since Jun 2025 — not lifetime ATH"
          hint="pct_from_ath compares the adjusted close with the highest adjusted high in AlphaDesk's loaded history (from June 2025). It is not a lifetime all-time high."
        />
        <StatTile label="AT20" value={s.at20_cr !== null ? `₹${fmtNum(s.at20_cr, 1)} Cr` : "—"} sub="20-session median turnover" />
        <StatTile
          label="Vol × 20D"
          value={s.vol_ratio_20 !== null ? `${fmtNum(s.vol_ratio_20, 2)}×` : "—"}
          sub="today vs prior 20-session avg"
          tone={s.vol_ratio_20 !== null && Number(s.vol_ratio_20) >= 2 ? "brand" : "neutral"}
        />
        <StatTile
          label="10D range"
          value={s.range_10d_pct !== null ? `${fmtNum(s.range_10d_pct, 1)}%` : "—"}
          sub={s.range_60d_pct !== null ? `60D range ${fmtNum(s.range_60d_pct, 1)}%` : "range needs 10 sessions"}
        />
      </div>

      <Panel className="mb-5">
        <PanelHeader
          eyebrow="Calculated · split/bonus-adjusted OHLC"
          title={
            <span className="inline-flex items-center gap-1.5">
              <BarChart3 className="h-4 w-4 text-brand" aria-hidden />
              Price history
            </span>
          }
          subtitle={
            <>
              Candlesticks are the raw NSE open, high, low and close multiplied by the stored{" "}
              <code className="rounded bg-surface-muted px-1 text-[11px]">adj_factor</code> so the
              chart lines up with the 20/50/200-day moving averages and the setup rules. The split/bonus
              adjusted close is <span className="font-medium text-ink">₹{fmtNum(detail.adj_close, 2)}</span>{" "}
              (raw close ₹{fmtNum(rawClose, 2)}). Hover or drag over the chart to read any session.
            </>
          }
          right={
            <span className="text-[10.5px] text-subtle">
              {detail.barsSessions} sessions stored since {detail.barsSince ? fmtDateIN(detail.barsSince) : "—"}
            </span>
          }
        />
        <div className="px-4 py-4 sm:px-5">
          <PriceChart bars={detail.bars} symbol={s.symbol} />
        </div>
        <div className="border-t border-line px-5 py-3 text-[11px] leading-relaxed text-subtle">
          Coverage note: AlphaDesk&apos;s price history begins in June 2025, so “1Y”, “2Y” and “All”
          show only the sessions actually stored. Moving averages, RSI and the 5-stage trend are
          blank (“warm-up”) until each window is filled. Chart is EOD only — no intraday data.
        </div>
      </Panel>

      <div className="mb-5 grid grid-cols-1 gap-5 xl:grid-cols-[1.35fr_1fr]">
        <IndicatorPanel snapshot={s} fresh={freshness.daily_prices ?? null} />
        <SectorContext sector={detail.sector} />
      </div>

      <div className="mb-5">
        <FinancialsTable rows={detail.financials} symbol={s.symbol} />
      </div>

      <div className="mb-5">
        <ShareholdingTable rows={detail.shareholding} symbol={s.symbol} />
      </div>

      <div className="mb-5">
        <PeersTable peers={detail.peers} symbol={s.symbol} />
      </div>

      <Callout tone="neutral" className="mb-2">
        <span className="font-medium text-ink">Sourced:</span> raw OHLCV, delivery, series, listing
        date, sector map, financial results as filed/collected.{" "}
        <span className="font-medium text-ink">Calculated:</span> adjusted prices, moving averages,
        RSI, RS rank, AT20, 5-stage trend, swing setups, YoY and verdicts (formulas in{" "}
        <Link href="/methodology" className="text-brand underline decoration-brand/30 underline-offset-2">
          Methodology
        </Link>
        ; freshness in{" "}
        <Link href="/data-health" className="text-brand underline decoration-brand/30 underline-offset-2">
          Data Health
        </Link>
        ). Results freshness: <span className="font-medium text-ink">{freshFin?.status ?? "Unavailable"}</span>
        {freshFin?.last_success_at ? ` · last import ${fmtIstStamp(freshFin.last_success_at)}` : ""}. Details
        as of {detail.computedAt} IST.
      </Callout>
    </>
  );
}

/* --------------------------------------------------------------------------------------- */
/* Page                                                                                     */
/* --------------------------------------------------------------------------------------- */

export default async function StocksPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const symbol = (one(sp.symbol) ?? "").trim();
  const db = configuredDbStatus();

  if (!symbol) {
    return <Landing db={db} />;
  }
  if (!db.connected) {
    return <HeaderChrome db={db} />;
  }

  let detail: StockDetailPayload | null = null;
  try {
    detail = await getStockDetail(symbol);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Stock query failed";
    return (
      <>
        <PageHeader
          eyebrow="Stock Intelligence · ind_v1.1"
          title="Stock data could not be loaded."
          description={`The database answered but the lookup for “${symbol}” failed (${message}).`}
        />
        <Panel className="px-5 py-6 text-xs text-muted">
          Try again, or check{" "}
          <Link href="/data-health" className="font-medium text-brand underline underline-offset-2">
            Data Health
          </Link>
          .
        </Panel>
      </>
    );
  }

  if (!detail) return <NotFound symbol={symbol} />;

  const [freshness, watchlistSymbols] = await Promise.all([
    getFreshnessMap(),
    getWatchlistSymbolSet().catch(() => new Set<string>()),
  ]);
  return (
    <StockDetail
      detail={detail}
      freshness={freshness}
      quoteFresh={freshness.daily_prices ?? null}
      inWatchlist={watchlistSymbols.has(detail.snapshot.symbol.toUpperCase())}
    />
  );
}
