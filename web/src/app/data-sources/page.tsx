import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { configuredDbStatus } from "@/lib/db";
import { getDataSources } from "@/lib/queries";
import { cn, fmtDateIN, fmtIstStamp, fmtNum } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { SourceCards, type SourceTuple } from "@/components/data-sources/SourceCards";
import { ReferenceNotes } from "@/components/data-sources/ReferenceNotes";

export const dynamic = "force-dynamic";

export const metadata = { title: "Data Sources" };

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

function ClassBadges({ value }: { value: string }) {
  const codes = value
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  return (
    <>
      {codes.map((c) => (
        <Badge key={c} tone={c === "E" ? "brand" : c === "C" || c === "D" ? "warn" : "info"}>
          Class {c}
        </Badge>
      ))}
    </>
  );
}

export default async function DataSourcesPage() {
  const db = configuredDbStatus();
  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Reference"
          title="Data Sources"
          description="Every dataset in AlphaDesk cites its real origin, access method, classification (A–E) and terms of use."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  const data = await getDataSources().catch((err: unknown): Error => (err instanceof Error ? err : new Error(String(err))));
  if (data instanceof Error) {
    return (
      <>
        <PageHeader
          eyebrow="Reference"
          title="Data Sources"
          description="Every dataset in AlphaDesk cites its real origin, access method, classification (A–E) and terms of use."
        />
        <DbDisconnected db={{ configured: true, connected: false, error: data.message }} />
      </>
    );
  }
  const { sources, datasets } = data;

  return (
    <>
      <PageHeader
        eyebrow="Reference"
        title="Data Sources"
        description="Every dataset in AlphaDesk cites its real origin, access method, classification (A–E) and terms of use. Nothing here is scraped from a paid terminal or resold; data is pulled from official NSE and Nifty Indices public pages for one person's research, best effort."
        right={
          <Link
            href="/methodology"
            className="inline-flex items-center gap-1 text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
          >
            Formulas &amp; methodology <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        }
      />

      <section className="mb-7">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
            Registered sources
          </h2>
          <span className="text-[11px] text-subtle">
            {sources.length} source{sources.length === 1 ? "" : "s"}
          </span>
        </div>

        {sources.length === 0 ? (
          <Panel>
            <EmptyState
              title="No sources registered"
              message="Run `alphadesk init-db` to seed the source registry."
            />
          </Panel>
        ) : (
          <SourceCards
            rows={sources.map(
              (s): SourceTuple => [
                s.source_id,
                s.code,
                s.name,
                s.base_url,
                s.classification,
                s.expected_schedule,
                s.terms_note,
                s.personal_only,
              ],
            )}
          />
        )}
      </section>

      <Panel className="mb-7">
        <PanelHeader
          eyebrow="Lineage"
          title="Datasets & freshness"
          subtitle="Each stored dataset, where it comes from and when it last updated. Freshness labels are the same ones shown on every dashboard card."
          right={
            <Link
              href="/data-health"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
            >
              Open Data Health <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          }
        />
        <div className="thin-scroll overflow-x-auto px-5 py-2">
          {datasets.length === 0 ? (
            <EmptyState title="No datasets tracked yet" message="Run the engine setup and ingestion first." />
          ) : (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Dataset</th>
                  <th className={TH}>Source</th>
                  <th className={TH}>Class</th>
                  <th className={TH}>Cadence</th>
                  <th className={TH}>Latest data</th>
                  <th className={TH}>Last success</th>
                  <th className={cn(TH, "text-right")}>Rows</th>
                  <th className={cn(TH, "text-right")}>Warnings</th>
                  <th className={TH}>Freshness</th>
                </tr>
              </thead>
              <tbody>
                {datasets.map((d) => (
                  <tr key={d.dataset_key} className="border-b border-line/70 last:border-0">
                    <td className="px-3 py-2.5">
                      <div className="text-[12.5px] font-medium text-ink">{d.display_name}</div>
                      <div className="font-mono text-[10px] text-subtle">{d.dataset_key}</div>
                    </td>
                    <td className="px-3 py-2.5 text-[11.5px] text-muted">{d.source_name ?? "—"}</td>
                    <td className="px-3 py-2.5">
                      {d.classification ? <ClassBadges value={d.classification} /> : <span className="text-subtle">—</span>}
                    </td>
                    <td className="px-3 py-2.5 text-[11.5px] text-muted">{d.expected_cadence}</td>
                    <td className={TD}>{d.latest_data_date ? fmtDateIN(d.latest_data_date) : "—"}</td>
                    <td className={cn(TD, "text-[11px]")}>
                      {d.last_success_at ? fmtIstStamp(d.last_success_at) : "—"}
                    </td>
                    <td className={cn(TD, "text-right")}>{fmtNum(d.row_count, 0)}</td>
                    <td
                      className={cn(
                        TD,
                        "text-right",
                        d.warning_count > 0 ? "font-semibold text-warn" : "text-subtle",
                      )}
                    >
                      {fmtNum(d.warning_count, 0)}
                    </td>
                    <td className="px-3 py-2.5">
                      <FreshnessBadge status={d.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Panel>

      <ReferenceNotes />
    </>
  );
}
