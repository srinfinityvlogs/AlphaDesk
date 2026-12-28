import Link from "next/link";
import { checkDb } from "@/lib/db";
import {
  getFreshnessMap,
  getIndicesValuation,
  getSectorRrg,
  getSectorsOverview,
} from "@/lib/queries";
import { rrgDaysFor, type SectorCoverage } from "@/lib/sectors";
import { getSectorRevenueProfit } from "@/lib/stocks-server";
import { fmtDateIN, fmtIstStamp, fmtNum } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { SectorsView, type SectorsTabKey } from "@/components/sectors/SectorsView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Sectors" };

const DEFAULT_RRG = {
  mode: "sector_indices" as const,
  benchmark: "NIFTY_500",
  timeframe: "daily" as const,
};

const TAB_KEYS: SectorsTabKey[] = ["overview", "shift", "rrg", "indices", "revenue"];

function resolveTab(raw: string | string[] | undefined): SectorsTabKey {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return (TAB_KEYS as string[]).includes(v ?? "") ? (v as SectorsTabKey) : "overview";
}

export default async function SectorsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const initialTab = resolveTab(sp.tab);
  const db = await checkDb();
  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Sector Intelligence · sector_v1.0"
          title="Where is the market's strength rotating?"
          description="Price- and index-based sector intelligence: equal-weight stock-sector strength, 15-session rank shifts, an open Relative Rotation Graph approximation and the NSE index valuation table."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  const [overview, indices, initialRrg, freshness, initialRevenue] = await Promise.all([
    getSectorsOverview(),
    getIndicesValuation(),
    getSectorRrg({ ...DEFAULT_RRG, days: rrgDaysFor(DEFAULT_RRG.timeframe) }),
    getFreshnessMap(),
    getSectorRevenueProfit().catch(() => null),
  ]);

  const sectorFresh = freshness.sector_metrics ?? null;
  const indexFresh = freshness.index_daily ?? null;
  const historyFresh = freshness.index_history ?? null;
  const coverage = (sectorFresh?.details_json ?? null) as SectorCoverage | null;
  const latest = overview[0] ?? null;
  const mapped = coverage?.mapped_active_stocks ?? null;
  const universe = coverage?.active_universe ?? null;

  return (
    <>
      <PageHeader
        eyebrow="Sector Intelligence · sector_v1.0"
        title="Where is the market's strength rotating?"
        description={
          latest ? (
            <>
              Price- and index-based sector read for the latest completed session,{" "}
              <span className="font-medium text-ink">{fmtDateIN(latest.trade_date)}</span>.{" "}
              {latest.rows.length} NSE industry sectors built from{" "}
              {mapped !== null ? fmtNum(mapped, 0) : "mapped"} mapped mainboard stocks
              {universe !== null ? ` (${fmtNum(universe, 0)} active in the universe)` : ""}, tracked
              against five Nifty benchmarks — with sectoral shift, an open RRG approximation, the
              NSE index valuation table and a Revenue &amp; Profit tab built from stored quarterly
              results (fund_v1.0, partial coverage). Institutional flows live on the separate{" "}
              <Link href="/flows" className="font-medium text-brand hover:text-brand-strong">
                Flows
              </Link>{" "}
              page (flow_v1.0).
            </>
          ) : (
            "Price- and index-based sector intelligence: equal-weight stock-sector strength, 15-session rank shifts, an open Relative Rotation Graph approximation and the NSE index valuation table."
          )
        }
        right={
          <>
            <div className="flex items-center gap-2">
              <FreshnessBadge status={sectorFresh?.status} />
              <span className="text-[11px] text-subtle">
                {sectorFresh?.last_success_at
                  ? `Computed ${fmtIstStamp(sectorFresh.last_success_at)}`
                  : "Sector engine not computed yet"}
              </span>
            </div>
            <span className="text-[10.5px] text-subtle">
              Sector metrics: daily rows since {latest ? fmtDateIN(latest.first_date) : "—"}
            </span>
          </>
        }
      />

      {overview.length === 0 && indices.rows.length === 0 ? (
        <Panel>
          <EmptyState
            title="No sector intelligence computed yet"
            message={
              <>
                Run <code className="rounded bg-surface-muted px-1">alphadesk recompute-sectors</code>{" "}
                after prices and index history are loaded (or{" "}
                <code className="rounded bg-surface-muted px-1">alphadesk backfill-indices --years 6</code>{" "}
                for long index history). This page reads only stored data and never fabricates a
                snapshot.
              </>
            }
          />
        </Panel>
      ) : (
        <SectorsView
          overview={overview}
          indices={indices.rows.length > 0 ? indices : null}
          initialRrg={initialRrg}
          coverage={coverage}
          sectorStatus={sectorFresh?.status ?? null}
          indexStatus={indexFresh?.status ?? null}
          indexHistoryStatus={historyFresh?.status ?? null}
          initialTab={initialTab}
          initialRevenue={initialRevenue}
        />
      )}
    </>
  );
}
