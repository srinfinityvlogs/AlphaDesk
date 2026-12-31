import Link from "next/link";
import { configuredDbStatus } from "@/lib/db";
import { getConcallDetail } from "@/lib/concalls-server";
import { SECTION_LABELS } from "@/lib/concalls";
import { fmtCr, fmtDateIN, fmtNum, fmtPct } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { DbDisconnected, EmptyState, Callout } from "@/components/ui/StateViews";
import { Panel, PanelHeader } from "@/components/ui/Panel";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ symbol: string }>;
}) {
  const { symbol } = await params;
  const sym = decodeURIComponent(symbol).toUpperCase();
  return { title: `${sym} Con-Call · Earnings` };
}

type SP = Record<string, string | string[] | undefined>;

export default async function ConcallDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ symbol: string }>;
  searchParams: Promise<SP>;
}) {
  const { symbol } = await params;
  const sp = await searchParams;
  const dateParam = Array.isArray(sp.date) ? sp.date[0] : sp.date;
  const db = configuredDbStatus();

  if (!db.connected) {
    return (
      <>
        <PageHeader eyebrow="Stock Intelligence · Earnings" title={`Con-call — ${symbol}`} />
        <DbDisconnected db={db} />
      </>
    );
  }

  let detail = null;
  let error: string | null = null;
  try {
    detail = await getConcallDetail(
      decodeURIComponent(symbol),
      dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : null,
    );
  } catch (err) {
    error = err instanceof Error ? err.message : "Con-call query failed";
  }

  if (!detail) {
    return (
      <>
        <PageHeader eyebrow="Stock Intelligence · Earnings" title={`Con-call — ${symbol}`} />
        <Panel>
          <EmptyState
            title="No con-call found"
            message={
              error
                ? `The query failed (${error}).`
                : "No stored con-call for this symbol/date yet. Run alphadesk sync-concalls on the engine to refresh from NSE announcements."
            }
            action={
              <Link href="/earnings/con-calls" className="text-brand underline-offset-2 hover:underline">
                ← All con-calls
              </Link>
            }
          />
        </Panel>
      </>
    );
  }

  const docs = [
    detail.transcript_url && { label: "Transcript (PDF)", href: detail.transcript_url },
    detail.presentation_url && { label: "Investor presentation (PDF)", href: detail.presentation_url },
    detail.recording_url && { label: "Audio recording (filing)", href: detail.recording_url },
  ].filter(Boolean) as Array<{ label: string; href: string }>;

  const summary = detail.summary;
  const isLlm = summary?.method === "llm";
  const sections = summary?.sections ?? {};
  const sectionKeys = Object.keys(SECTION_LABELS).filter((k) => sections[k]?.length);

  return (
    <>
      <PageHeader
        eyebrow={`Stock Intelligence · Earnings${detail.quarter ? ` · ${detail.quarter}` : ""}`}
        title={`${detail.symbol} — ${detail.company_name}`}
        description={
          <>
            Earnings conference call on{" "}
            <span className="font-medium text-ink">{fmtDateIN(detail.call_date)}</span>
            {detail.call_time ? ` at ${detail.call_time}` : ""}
            {detail.sector_name ? ` · ${detail.sector_name}` : ""}. Documents are the
            exchange filings as submitted by the company.
          </>
        }
        right={
          <Link
            href="/earnings/con-calls"
            className="text-xs font-medium text-brand underline-offset-2 hover:underline"
          >
            ← All con-calls
          </Link>
        }
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {summary && (sectionKeys.length > 0 || (summary.key_quotes?.length ?? 0) > 0) ? (
            <Panel>
              <PanelHeader
                title="Call summary"
                eyebrow={isLlm ? "AI summary" : "Extractive summary"}
                subtitle={
                  summary.note ??
                  "Verbatim quotes selected by keyword from the transcript — not AI-generated. Read the transcript for context."
                }
              />
              <div className="space-y-5 px-5 py-4">
                {summary.key_quotes && summary.key_quotes.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-subtle">
                      {isLlm ? "Key points" : "Key quotes"}
                    </h3>
                    <ul className="mt-2 space-y-2">
                      {summary.key_quotes.map((q, i) => (
                        <li
                          key={i}
                          className="border-l-2 border-brand/40 pl-3 text-sm leading-relaxed text-ink"
                        >
                          {isLlm ? q : `“${q}”`}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {sectionKeys.map((key) => (
                  <div key={key}>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-subtle">
                      {SECTION_LABELS[key]}
                    </h3>
                    <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted">
                      {sections[key].map((q, i) => (
                        <li key={i}>{isLlm ? q : `“${q}”`}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </Panel>
          ) : (
            <Callout tone="info" title="No summary for this call">
              {detail.transcript_url
                ? "The transcript is linked on the right; a summary (AI-generated when an LLM key is configured, otherwise extractive keyword quotes) is generated during sync-concalls when the PDF text can be read."
                : "No transcript has been filed for this call yet — check the documents on the right and re-run sync-concalls after the call."}
            </Callout>
          )}

          {detail.results.length > 0 && (
            <Panel>
              <PanelHeader
                title="Results snapshot"
                subtitle="Latest stored quarters from financial_results (₹ crore, consolidated preferred)."
              />
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-subtle">
                      <th className="px-4 py-3 font-semibold">Quarter</th>
                      <th className="px-4 py-3 text-right font-semibold">Revenue</th>
                      <th className="px-4 py-3 text-right font-semibold">Sales YoY</th>
                      <th className="px-4 py-3 text-right font-semibold">Net profit</th>
                      <th className="px-4 py-3 text-right font-semibold">Profit YoY</th>
                      <th className="px-4 py-3 text-right font-semibold">OPM</th>
                      <th className="px-4 py-3 text-right font-semibold">EPS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.results.map((r) => (
                      <tr key={r.period_end} className="border-b border-line/60 last:border-0">
                        <td className="px-4 py-2.5 font-medium text-ink">
                          {r.fy_label}
                          <span className="block text-[11px] font-normal text-subtle">
                            ended {fmtDateIN(r.period_end)}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right text-muted">{fmtCr(r.revenue_cr)}</td>
                        <td className="px-4 py-2.5 text-right text-muted">{fmtPct(r.sales_yoy_pct, 1)}</td>
                        <td className="px-4 py-2.5 text-right text-muted">{fmtCr(r.net_profit_cr)}</td>
                        <td className="px-4 py-2.5 text-right text-muted">{fmtPct(r.profit_yoy_pct, 1)}</td>
                        <td className="px-4 py-2.5 text-right text-muted">{fmtPct(r.opm_pct, 1, false)}</td>
                        <td className="px-4 py-2.5 text-right text-muted">{fmtNum(r.eps)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </div>

        <div className="space-y-5">
          <Panel>
            <PanelHeader title="Documents" subtitle="Exchange filings (NSE archives)." />
            <ul className="space-y-2 px-5 py-4 text-sm">
              {docs.length ? (
                docs.map((d) => (
                  <li key={d.label}>
                    <a
                      href={d.href}
                      target="_blank"
                      rel="noreferrer"
                      className="text-brand underline-offset-2 hover:underline"
                    >
                      {d.label} ↗
                    </a>
                  </li>
                ))
              ) : (
                <li className="text-muted">
                  No documents filed yet — schedule intimation only.
                </li>
              )}
            </ul>
          </Panel>

          {detail.otherCalls.length > 0 && (
            <Panel>
              <PanelHeader title="Other calls" subtitle={`Earlier/later ${detail.symbol} con-calls.`} />
              <ul className="divide-y divide-line/60 px-5 py-2 text-sm">
                {detail.otherCalls.map((c) => (
                  <li key={c.call_date} className="flex items-center justify-between py-2.5">
                    <Link
                      href={`/earnings/con-calls/${encodeURIComponent(c.symbol)}?date=${c.call_date}`}
                      className="font-medium text-ink underline-offset-2 hover:underline"
                    >
                      {fmtDateIN(c.call_date)}
                    </Link>
                    <span className="text-xs text-muted">
                      {c.quarter ?? ""}
                      {c.has_summary ? " · summary" : ""}
                      {c.transcript_url ? " · transcript" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
