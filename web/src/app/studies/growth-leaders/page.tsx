import Link from "next/link";
import { Database } from "lucide-react";
import { configuredDbStatus } from "@/lib/db";
import { fmtDateIN } from "@/lib/format";
import { getGrowthLeaders } from "@/lib/studies-server";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { GrowthLeadersView } from "@/components/studies/GrowthLeadersView";

export const dynamic = "force-dynamic";
export const metadata = { title: "Next Growth Leaders · Studies" };

export default async function GrowthLeadersPage() {
  const db = configuredDbStatus();
  const header = (
    <PageHeader
      eyebrow="Studies · Growth Leaders"
      title="Where growth is showing up now"
      description="Sector growth ranking and the fastest-growing profitable companies from the latest reported quarter in your stored results — a starting list for research, not a buy list. One quarter of YoY growth is noisy; check the multi-quarter trend on each stock page."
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

  const data = await getGrowthLeaders().catch(() => null);
  if (!data || !data.period_end) {
    return (
      <>
        {header}
        <Panel>
          <EmptyState
            icon={Database}
            title="No sector fundamentals stored yet"
            message={
              <>
                Import results and recompute fundamentals on the Mac (
                <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px]">.venv/bin/alphadesk recompute-fundamentals</code>
                ), then reload.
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
      <GrowthLeadersView data={data} />
      <Panel className="mt-5 p-5">
        <p className="text-[11.5px] leading-relaxed text-muted">
          <strong className="font-medium text-ink">Methodology:</strong> latest stored quarter{" "}
          {data.fy_label ?? ""} (period ended {fmtDateIN(data.period_end)}). Sector medians and blended rank come
          from <code className="rounded bg-surface-muted px-1 text-[11px]">sector_fundamentals_quarterly</code>{" "}
          (fund_v1.0). Company growth score is the mean of sales and profit YoY, each capped at +200%, restricted to
          quarterly revenue ≥ ₹50 cr and positive PAT so micro-base spikes don&apos;t dominate. Preferred basis is
          consolidated where both are stored.
        </p>
      </Panel>
    </>
  );
}
