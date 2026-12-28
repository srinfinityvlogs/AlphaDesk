import { checkDb } from "@/lib/db";
import { getBreadthHistory, getFreshnessMap } from "@/lib/queries";
import { fmtDateIN, fmtIstStamp } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { BreadthView } from "@/components/breadth/BreadthView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Market Breadth" };

export default async function BreadthPage() {
  const db = await checkDb();
  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Market Breadth · breadth_v1.0"
          title="How broad is the move?"
          description="Equal-weight participation of NSE mainboard stocks: advances vs declines, share above key moving averages, new highs and lows, trend stages and a 10-check regime."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  const [rows, freshness] = await Promise.all([getBreadthHistory(400), getFreshnessMap()]);
  const latest = rows.length > 0 ? rows[rows.length - 1] : null;
  const breadthFreshness = freshness.market_breadth ?? null;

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
              {fmtDateIN(rows[0].trade_date)} → {fmtDateIN(latest.trade_date)}. Every number below
              is calculated from official EOD prices and carries the same freshness.
            </>
          ) : (
            "Equal-weight participation of the active NSE mainboard universe, calculated from official EOD prices."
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
          rows={rows}
          breadthStatus={breadthFreshness?.status ?? null}
          lastSuccessAt={breadthFreshness?.last_success_at ?? null}
        />
      )}
    </>
  );
}
