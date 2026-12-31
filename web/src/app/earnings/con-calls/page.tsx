import Link from "next/link";
import { configuredDbStatus } from "@/lib/db";
import { getConcalls } from "@/lib/concalls-server";
import { PageHeader } from "@/components/ui/PageHeader";
import { DbDisconnected, EmptyState, Callout } from "@/components/ui/StateViews";
import { Panel } from "@/components/ui/Panel";
import { ConcallsView } from "@/components/earnings/ConcallsView";

export const dynamic = "force-dynamic";
export const metadata = { title: "Earnings Con-Calls" };

export default async function ConcallsPage() {
  const db = configuredDbStatus();
  const header = (
    <PageHeader
      eyebrow="Stock Intelligence · Earnings"
      title="Earnings con-calls — schedules, transcripts, recordings."
      description="Conference-call intimations, transcripts, investor presentations and audio recordings filed with NSE under SEBI LODR Regulation 30, merged into one row per call. Summaries, where present, are labelled AI-generated (when an LLM key is configured) or extractive keyword quotes — always check the linked transcript."
      right={
        <Link
          href="/earnings"
          className="text-xs font-medium text-brand underline-offset-2 hover:underline"
        >
          ← Earnings calendar &amp; screener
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

  let payload;
  try {
    payload = await getConcalls();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Con-calls query failed";
    return (
      <>
        {header}
        <Panel>
          <EmptyState
            title="Con-calls could not be loaded"
            message={<>The database answered but the query failed ({message}).</>}
          />
        </Panel>
      </>
    );
  }

  if (!payload.tableReady) {
    return (
      <>
        {header}
        <Callout tone="warn" title="No con-call data yet">
          The <code className="rounded bg-surface-muted px-1">concalls</code> table has not
          been created on this database. Run{" "}
          <code className="rounded bg-surface-muted px-1">alphadesk sync-concalls</code> on
          the engine (Mac) — it creates the table and backfills the last 45 days of NSE
          announcements.
        </Callout>
      </>
    );
  }

  return (
    <>
      {header}
      <ConcallsView
        upcoming={payload.upcoming}
        past={payload.past}
        withSummary={payload.withSummary}
      />
      <p className="mt-4 text-[11px] leading-relaxed text-subtle">
        Source: NSE corporate announcements (personal research use). Call dates and quarters
        are parsed from filing text and can occasionally be off — the linked filing is the
        record. Coverage is NSE-listed companies that file call intimations/transcripts;
        BSE-only listings are not covered.
      </p>
    </>
  );
}
