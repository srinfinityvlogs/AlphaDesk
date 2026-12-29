import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { configuredDbStatus } from "@/lib/db";
import { getFreshnessMap, type FreshnessRow } from "@/lib/queries";
import { getWatchlist } from "@/lib/watchlist-server";
import type { WatchlistRow } from "@/lib/watchlist";
import { WatchlistWorkspace } from "@/components/watchlist/WatchlistWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { DbDisconnected, ErrorState } from "@/components/ui/StateViews";

export const dynamic = "force-dynamic";

export const metadata = { title: "Watchlist" };

export default async function WatchlistPage() {
  const db = configuredDbStatus();

  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Personal workspace · Phase 7"
          title="Watchlist"
          description="Track the stocks you care about with a short note, their latest stored EOD close, and the ind_v1.1 indicators. Stored in your own Postgres database — no accounts, no sharing."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  let freshness: Record<string, FreshnessRow> = {};
  let items: WatchlistRow[] = [];
  let loadError: string | null = null;
  try {
    [freshness, items] = await Promise.all([getFreshnessMap(), getWatchlist()]);
  } catch (err) {
    loadError = err instanceof Error ? err.message : "Watchlist query failed";
  }

  return (
    <>
      <PageHeader
        eyebrow="Personal workspace · Phase 7"
        title="Watchlist"
        description="The stocks you are following, ranked by when you added them. Star any stock from its detail page, add notes, and jump straight into the journal when an idea becomes a trade. Every quote and indicator is the latest stored NSE end-of-day value, never a live tick."
        right={
          <>
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <FreshnessBadge status={freshness.daily_prices?.status} />
              <FreshnessBadge status={freshness.sector_metrics?.status} />
            </div>
            <div className="flex flex-wrap items-center justify-end gap-3 text-[11px] text-subtle">
              <Link
                href="/journal"
                className="focus-ring inline-flex items-center gap-1 font-medium text-brand transition-colors hover:text-brand-strong"
              >
                Open Journal <ArrowRight className="h-3 w-3" aria-hidden />
              </Link>
              <Link
                href="/data-health"
                className="focus-ring inline-flex items-center gap-1 font-medium text-brand transition-colors hover:text-brand-strong"
              >
                Data Health <ArrowRight className="h-3 w-3" aria-hidden />
              </Link>
            </div>
          </>
        }
      />

      {loadError ? (
        <ErrorState
          title="Watchlist could not be loaded"
          message={
            <>
              The database answered but the watchlist query failed ({loadError}). If this is a fresh database, run{" "}
              <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">.venv/bin/alphadesk init-db</code>{" "}
              from <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">engine/</code> to create the{" "}
              <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">watchlists</code> table, then reload.
              Details are on the{" "}
              <Link href="/data-health" className="font-medium text-brand underline underline-offset-2">
                Data Health
              </Link>{" "}
              page.
            </>
          }
        />
      ) : (
        <WatchlistWorkspace initialItems={items} />
      )}
    </>
  );
}
