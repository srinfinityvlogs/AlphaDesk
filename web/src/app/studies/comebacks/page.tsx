import Link from "next/link";
import { Database } from "lucide-react";
import { configuredDbStatus } from "@/lib/db";
import { getComebacks } from "@/lib/research-server";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { ComebacksViewLazy as ComebacksView } from "@/components/research/StudyViewsLazy";

export const dynamic = "force-dynamic";
export const metadata = { title: "Fell 90%, Came Back · Studies" };

export default async function ComebacksStudyPage() {
  const db = configuredDbStatus();
  const header = (
    <PageHeader
      eyebrow="Studies · Comebacks"
      title="Fell 90%, came back"
      description="Stocks that fell ≥90% from a peak and then rose ≥5× from the trough, from the 20-year local archive (same snapshot as Market Data → Comebacks). The base rate matters: most 90% falls never come back, and delisted stocks are absent from the archive."
      right={
        <Link href="/studies" className="text-[12px] font-medium text-brand hover:text-brand-strong">
          ← All studies
        </Link>
      }
    />
  );
  if (!db.connected) {
    return (
      <>
        {header}
        <DbDisconnected db={db} />
      </>
    );
  }

  const study = await getComebacks().catch(() => null);
  if (!study) {
    return (
      <>
        {header}
        <Panel>
          <EmptyState
            icon={Database}
            title="Comebacks study has not been generated yet"
            message={
              <>
                Run <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px]">.venv/bin/alphadesk backfill-history</code>{" "}
                once, then <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px]">.venv/bin/alphadesk run-studies</code>{" "}
                on the Mac to persist the snapshot.
              </>
            }
          />
        </Panel>
      </>
    );
  }

  return (
    <>
      {header}
      <ComebacksView
        summary={study.summary}
        rows={study.rows}
        cases={study.cases}
        caveats={study.meta?.caveats ?? ""}
        asOf={study.meta?.as_of_date ?? null}
      />
      <Panel className="mt-5 p-5">
        <p className="text-[11.5px] leading-relaxed text-muted">
          <strong className="font-medium text-ink">Methodology:</strong> a comeback is a ≥90% peak-to-trough fall in
          split-adjusted close followed by a ≥5× rise from the trough, with the stage-2 reclaim rule described in the
          study snapshot. Prices exclude dividends, costs and taxes; current sector labels are applied to all
          history. This is a description of the past, not a recommendation to catch falling knives.
        </p>
      </Panel>
    </>
  );
}
