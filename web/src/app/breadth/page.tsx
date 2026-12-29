import { configuredDbStatus } from "@/lib/db";
import { getBreadthHistory, getFreshnessMap, getIntradayBreadth } from "@/lib/queries";
import { fmtDateIN, fmtIstStamp } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { BreadthView, type BreadthHistoryPoint } from "@/components/breadth/BreadthView";

const round2 = (v: number | null): number | null => (v === null ? null : Math.round(v * 100) / 100);

export const dynamic = "force-dynamic";

export const metadata = { title: "Market Breadth" };

export default async function BreadthPage() {
  const db = configuredDbStatus();
  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Market Breadth · breadth_v1.0"
          title="How broad is the move?"
          description="Equal-weight participation of NSE mainboard stocks: advances vs declines, share above key moving averages, new highs and lows, trend stages and a 10-check regime — plus an optional intraday near-high / near-low layer from broker quotes every 5 minutes, 09:15–15:30 IST."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  const data = await Promise.all([
    getBreadthHistory(400),
    getFreshnessMap(),
    getIntradayBreadth(),
  ]).then(
    (v) => ({ ok: true as const, v }),
    (err: unknown) => ({ ok: false as const, err: err instanceof Error ? err : new Error(String(err)) }),
  );
  if (!data.ok) {
    return (
      <>
        <PageHeader
          eyebrow="Market Breadth · breadth_v1.0"
          title="How broad is the move?"
          description="Equal-weight participation of NSE mainboard stocks, calculated from official EOD prices, plus an optional intraday broker-quote layer."
        />
        <DbDisconnected db={{ configured: true, connected: false, error: data.err.message }} />
      </>
    );
  }
  const [rows, freshness, intraday] = data.v;
  const latest = rows.length > 0 ? rows[rows.length - 1] : null;
  const breadthFreshness = freshness.market_breadth ?? null;
  const intradayFreshness = freshness.intraday_breadth ?? null;
  const todayIst = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  return (
    <>
      <PageHeader
        eyebrow="Market Breadth · breadth_v1.0"
        title="How broad is the move?"
        description={
          latest ? (
            <>
              Equal-weight participation of the active NSE mainboard universe (EQ / BE / BZ; ETFs
              and REITs excluded). History: {rows.length} sessions,{" "}
              {fmtDateIN(rows[0].trade_date)} → {fmtDateIN(latest.trade_date)}. The EOD breadth
              below is calculated from official EOD prices; the intraday layer is an optional
              broker-quote feed (intraday_v1.0) with its own freshness.
            </>
          ) : (
            "Equal-weight participation of the active NSE mainboard universe, calculated from official EOD prices, plus an optional intraday broker-quote layer."
          )
        }
        right={
          <>
            <FreshnessBadge status={breadthFreshness?.status} />
            <span className="text-[11px] text-subtle">
              {breadthFreshness?.last_success_at
                ? `Computed ${fmtIstStamp(breadthFreshness.last_success_at)}`
                : "Not computed yet"}
            </span>
          </>
        }
      />

      {rows.length === 0 || !latest ? (
        <Panel>
          <EmptyState
            title="No breadth history yet"
            message="The engine computes market breadth from stored EOD prices. Run `alphadesk backfill` or `alphadesk daily`, then reload this page."
          />
        </Panel>
      ) : (
        <BreadthView
          latest={latest}
          history={rows.map(
            (r): BreadthHistoryPoint => [
              r.trade_date,
              round2(r.pct_above_20dma),
              round2(r.pct_above_50dma),
              round2(r.pct_above_200dma),
              r.n_elig_20dma,
              r.n_elig_50dma,
              r.n_elig_200dma,
              r.nh_52w,
              r.nl_52w,
            ],
          )}
          log={rows
            .slice(-15)
            .reverse()
            .map((r) => ({
              trade_date: r.trade_date,
              advances: r.advances,
              declines: r.declines,
              ad_ratio: round2(r.ad_ratio),
              pct_above_20dma: round2(r.pct_above_20dma),
              pct_above_50dma: round2(r.pct_above_50dma),
              pct_above_200dma: round2(r.pct_above_200dma),
              nh_52w: r.nh_52w,
              nl_52w: r.nl_52w,
              breadth_label: r.breadth_label,
              regime_score: r.regime_score,
              regime_label: r.regime_label,
            }))}
          breadthStatus={breadthFreshness?.status ?? null}
          lastSuccessAt={breadthFreshness?.last_success_at ?? null}
          intraday={intraday}
          intradayFreshness={intradayFreshness}
          todayIst={todayIst}
        />
      )}
    </>
  );
}
