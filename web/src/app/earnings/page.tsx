import { configuredDbStatus } from "@/lib/db";
import { getEarningsData } from "@/lib/stocks-server";
import { fmtDateIN, fmtIstStamp } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { Panel } from "@/components/ui/Panel";
import { EarningsView } from "@/components/earnings/EarningsView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Earnings" };

type SP = Record<string, string | string[] | undefined>;

function one(v: string | string[] | undefined): string | undefined {
  if (Array.isArray(v)) return v[0];
  return v;
}

export default async function EarningsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const db = configuredDbStatus();

  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Stock Intelligence · fund_v1.0"
          title="Earnings — quarterly results, read honestly."
          description="Quarterly revenue, margins, net profit and a rule-based verdict for India's listed companies, with an upcoming expected-earnings calendar."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  let payload;
  try {
    payload = await getEarningsData({
      q: one(sp.q),
      sort: one(sp.sort),
      verdict: one(sp.verdict),
      showAll: one(sp.showAll) === "1",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Earnings query failed";
    return (
      <>
        <PageHeader
          eyebrow="Stock Intelligence · fund_v1.0"
          title="Earnings — quarterly results, read honestly."
          description="Quarterly revenue, margins, net profit and a rule-based verdict for India's listed companies."
        />
        <Panel>
          <EmptyState
            title="Earnings data could not be loaded"
            message={
              <>
                The database answered but the earnings query failed ({message}). Check{" "}
                <a href="/data-health" className="text-brand underline underline-offset-2">
                  Data Health
                </a>{" "}
                or re-run <code className="rounded bg-surface-muted px-1">alphadesk recompute-fundamentals</code>.
              </>
            }
          />
        </Panel>
      </>
    );
  }

  const latest = payload.quarters[0] ?? null;
  const { freshness: _freshness, computedAt: _computedAt, ...viewPayload } = payload;
  const freshFr = payload.freshness.financial_results;
  const freshEv = payload.freshness.corporate_events;

  return (
    <>
      <PageHeader
        eyebrow="Stock Intelligence · fund_v1.0"
        title="Earnings — quarterly results, read honestly."
        description={
          latest ? (
            <>
              Latest quarter stored:{" "}
              <span className="font-medium text-ink">
                {latest.fy_label} (ended {fmtDateIN(latest.period_end)})
              </span>{" "}
              with {latest.companies.toLocaleString("en-IN")} companies reported so far across{" "}
              {payload.quarters.length} stored quarter{payload.quarters.length === 1 ? "" : "s"}. Every
              figure is sourced from the Yahoo Finance fallback or your own uploads — coverage is
              partial and labelled as such.
            </>
          ) : (
            "Quarterly revenue, margins, net profit and a rule-based verdict for India's listed companies, with an upcoming expected-earnings calendar."
          )
        }
        right={
          <>
            <div className="flex flex-wrap items-center gap-2">
              <FreshnessBadge status={freshFr?.status} />
              <span className="text-[11px] text-subtle">
                {freshFr?.last_success_at
                  ? `Results updated ${fmtIstStamp(freshFr.last_success_at)}`
                  : "No results import recorded yet"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <FreshnessBadge status={freshEv?.status} />
              <span className="text-[11px] text-subtle">
                {freshEv?.last_success_at
                  ? `Calendar updated ${fmtIstStamp(freshEv.last_success_at)}`
                  : "Calendar not refreshed yet"}
              </span>
            </div>
            <span className="text-[10.5px] text-subtle">Fundamentals engine fund_v1.0 · EOD</span>
            <a
              href="/earnings/con-calls"
              className="text-xs font-medium text-brand underline-offset-2 hover:underline"
            >
              Earnings con-calls →
            </a>
          </>
        }
      />
      <EarningsView payload={viewPayload} />
    </>
  );
}
