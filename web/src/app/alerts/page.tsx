import { configuredDbStatus } from "@/lib/db";
import { getAlerts } from "@/lib/alerts-server";
import type { AlertRow } from "@/lib/alerts";
import { normalizeWatchSymbol } from "@/lib/watchlist";
import { AlertsWorkspace } from "@/components/alerts/AlertsWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { DbDisconnected, ErrorState } from "@/components/ui/StateViews";

export const dynamic = "force-dynamic";

export const metadata = { title: "Alerts" };

export default async function AlertsPage({
  searchParams,
}: {
  searchParams: Promise<{ symbol?: string }>;
}) {
  const db = configuredDbStatus();
  const initialSymbol = normalizeWatchSymbol((await searchParams).symbol ?? "") ?? "";

  const header = (
    <PageHeader
      eyebrow="Personal workspace · alerts"
      title="Alerts"
      description="Price, move, DMA-cross and results-date alerts on your stocks, pushed to Telegram or email after each end-of-day ingest. Stored in your own Postgres — no accounts, no sharing."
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

  let items: AlertRow[] = [];
  let loadError: string | null = null;
  try {
    items = await getAlerts();
  } catch (err) {
    loadError = err instanceof Error ? err.message : "Alerts query failed";
  }

  return (
    <>
      {header}
      {loadError ? (
        <ErrorState
          title="Alerts could not be loaded"
          message={
            <>
              The database answered but the alerts query failed ({loadError}). If this is a
              fresh database, run{" "}
              <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">
                .venv/bin/alphadesk init-db
              </code>{" "}
              from <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">engine/</code>{" "}
              to create the <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">alerts</code>{" "}
              table, then reload.
            </>
          }
        />
      ) : (
        <AlertsWorkspace initialItems={items} initialSymbol={initialSymbol} />
      )}
    </>
  );
}
