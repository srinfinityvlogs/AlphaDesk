import { configuredDbStatus } from "@/lib/db";
import { getDealsPayload, getFlowsPayload, getShareholdingScreensPayload } from "@/lib/flows-server";
import { fmtDateIN, fmtIstStamp } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { Panel } from "@/components/ui/Panel";
import { FlowsView, type FlowsTabKey } from "@/components/flows/FlowsView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Flows" };

type SP = Record<string, string | string[] | undefined>;

function one(v: string | string[] | undefined): string | undefined {
  if (Array.isArray(v)) return v[0];
  return v;
}

function resolveTab(tab: string | undefined, view: string | undefined): FlowsTabKey {
  if (view === "deals" || view === "stocks") return view;
  return tab === "fpi" ? "fpi" : "cash";
}

export default async function FlowsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const initialTab = resolveTab(one(sp.tab), one(sp.view));
  const period = one(sp.period) ?? null;
  const db = configuredDbStatus();

  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Institutional Flows · flow_v1.0"
          title="Where is institutional money actually going?"
          description="Daily FII/FPI and DII cash-market flows from NSE, and fortnightly sector-wise FPI net investment and assets under custody from NSDL — in two strictly separate datasets."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  let payload;
  let deals = null;
  let stocks = null;
  try {
    payload = await getFlowsPayload(initialTab === "fpi" ? period : null);
    if (initialTab === "deals") deals = await getDealsPayload();
    if (initialTab === "stocks") stocks = await getShareholdingScreensPayload();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Flows query failed";
    return (
      <>
        <PageHeader
          eyebrow="Institutional Flows · flow_v1.0"
          title="Where is institutional money actually going?"
          description="Daily FII/FPI and DII cash-market flows from NSE, and fortnightly sector-wise FPI net investment and assets under custody from NSDL."
        />
        <Panel>
          <EmptyState
            title="Institutional flows could not be loaded"
            message={
              <>
                The database answered but the flows query failed ({message}). Check{" "}
                <a href="/data-health" className="text-brand underline underline-offset-2">
                  Data Health
                </a>{" "}
                or re-run <code className="rounded bg-surface-muted px-1">alphadesk recompute-flows</code>.
              </>
            }
          />
        </Panel>
      </>
    );
  }

  const freshCash = payload.freshness.institutional_flows;
  const freshFpi = payload.freshness.fpi_sector_flows;
  const primaryCash =
    payload.cash.segments.find((s) => s.key === payload.cash.primary) ?? payload.cash.segments[0] ?? null;
  const latestFpi = payload.fpi.periods[0] ?? null;

  return (
    <>
      <PageHeader
        eyebrow="Institutional Flows · flow_v1.0"
        title="Where is institutional money actually going?"
        description={
          <>
            Daily FII/FPI and DII cash-market flows from NSE, and fortnightly sector-wise FPI net
            investment and assets under custody from NSDL — kept in two separate datasets so they
            are never double-counted.
            {latestFpi && primaryCash?.latest ? (
              <>
                {" "}
                Latest stored: NSE cash session{" "}
                <span className="font-medium text-ink">{fmtDateIN(primaryCash.latest.date)}</span> and
                NSDL FPI fortnight ended{" "}
                <span className="font-medium text-ink">{fmtDateIN(latestFpi.period_end)}</span>.
              </>
            ) : null}
          </>
        }
        right={
          <>
            <div className="flex flex-wrap items-center gap-2">
              <FreshnessBadge status={freshCash?.status} />
              <span className="text-[11px] text-subtle">
                {freshCash?.last_success_at
                  ? `FII/DII cash updated ${fmtIstStamp(freshCash.last_success_at)}`
                  : primaryCash?.latest
                    ? `Latest session ${fmtDateIN(primaryCash.latest.date)}`
                    : "No FII/DII cash sync recorded yet"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <FreshnessBadge status={freshFpi?.status} />
              <span className="text-[11px] text-subtle">
                {freshFpi?.last_success_at
                  ? `NSDL FPI updated ${fmtIstStamp(freshFpi.last_success_at)}`
                  : latestFpi
                    ? `Latest fortnight ended ${fmtDateIN(latestFpi.period_end)}`
                    : "No NSDL FPI rows recorded yet"}
              </span>
            </div>
            <span className="text-[10.5px] text-subtle">Flows engine flow_v1.0 · provisional cash · fortnightly FPI</span>
          </>
        }
      />
      <FlowsView
        initialTab={initialTab}
        cash={initialTab === "cash" ? payload.cash : null}
        fpi={initialTab === "fpi" ? payload.fpi : null}
        deals={deals}
        stocks={stocks}
        freshness={payload.freshness}
        cashDays={primaryCash?.days.length ?? 0}
        fpiPeriods={payload.fpi.periods.length}
      />
    </>
  );
}
