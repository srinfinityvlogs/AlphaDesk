import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { configuredDbStatus } from "@/lib/db";
import { getFreshnessMap, type FreshnessRow } from "@/lib/queries";
import { listJournalEntries } from "@/lib/journal-server";
import { normalizeWatchSymbol } from "@/lib/watchlist";
import type { JournalRow } from "@/lib/journal";
import { JournalWorkspace } from "@/components/journal/JournalWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { DbDisconnected, ErrorState } from "@/components/ui/StateViews";

export const dynamic = "force-dynamic";

export const metadata = { title: "Journal" };

type SP = Record<string, string | string[] | undefined>;

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export default async function JournalPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const rawSymbol = one(sp.symbol);
  const defaultSymbol = rawSymbol ? normalizeWatchSymbol(rawSymbol) ?? undefined : undefined;
  const openForm = one(sp.new) === "1" && Boolean(defaultSymbol);
  const db = configuredDbStatus();

  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Personal workspace · Phase 7"
          title="Journal"
          description="An optional, manual trading journal: log the entry, risk plan and outcome; P&L and R-multiples are calculated on read from your own numbers and the latest stored EOD close."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  let freshness: Record<string, FreshnessRow> = {};
  let entries: JournalRow[] = [];
  let loadError: string | null = null;
  try {
    [freshness, entries] = await Promise.all([getFreshnessMap(), listJournalEntries()]);
  } catch (err) {
    loadError = err instanceof Error ? err.message : "Journal query failed";
  }

  return (
    <>
      <PageHeader
        eyebrow="Personal workspace · Phase 7"
        title="Journal"
        description="Write down the trade while it is fresh: entry, quantity, stop, target and the reasoning. Closed trades show realized P&L; open trades are marked at the latest stored NSE close (EOD, never live). The journal is optional and completely manual — no broker sync, no orders."
        right={
          <>
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <FreshnessBadge status={freshness.daily_prices?.status} />
            </div>
            <div className="flex flex-wrap items-center justify-end gap-3 text-[11px] text-subtle">
              <Link
                href="/watchlist"
                className="focus-ring inline-flex items-center gap-1 font-medium text-brand transition-colors hover:text-brand-strong"
              >
                Watchlist <ArrowRight className="h-3 w-3" aria-hidden />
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
          title="Journal could not be loaded"
          message={
            <>
              The database answered but the journal query failed ({loadError}). If this is a fresh database, run{" "}
              <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">.venv/bin/alphadesk init-db</code>{" "}
              from <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">engine/</code> to create the{" "}
              <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">journal_entries</code> table, then
              reload. Details are on the{" "}
              <Link href="/data-health" className="font-medium text-brand underline underline-offset-2">
                Data Health
              </Link>{" "}
              page.
            </>
          }
        />
      ) : (
        <JournalWorkspace initialEntries={entries} defaultSymbol={defaultSymbol} initialFormOpen={openForm} />
      )}
    </>
  );
}
