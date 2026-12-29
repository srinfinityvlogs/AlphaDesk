import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, FileText, ListTree } from "lucide-react";
import { configuredDbStatus } from "@/lib/db";
import { getReportById } from "@/lib/reports-server";
import {
  fmtReportDate,
  fmtReportStamp,
  reportStatusMeta,
  reportTypeMeta,
} from "@/lib/reports";
import { cn, fmtNum } from "@/lib/format";
import { TONE_CLASSES, freshnessMeta } from "@/lib/ui";
import { DbDisconnected } from "@/components/ui/StateViews";
import { ReportReaderControls } from "@/components/reports/ReportReaderControls";
import { ReportSectionBlocks } from "@/components/reports/ReportBlocks";
import type { ReportMissing, ReportSection } from "@/lib/reports-server";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  try {
    const payload = await getReportById(id);
    if (!payload) return { title: "Report not found" };
    return {
      title: payload.report.title,
      description: payload.report.subtitle ?? "AlphaDesk automated market report.",
    };
  } catch {
    return { title: "Report" };
  }
}

function StatusChip({ status, className }: { status: string; className?: string }) {
  const meta = reportStatusMeta(status);
  return (
    <span
      title={meta.hint}
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-[0.22em] text-[0.68em] font-semibold leading-[1.45] tracking-[0.04em]",
        TONE_CLASSES[meta.tone],
        className,
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-80" aria-hidden />
      {meta.label}
    </span>
  );
}

function FreshnessChip({ status, className }: { status: string; className?: string }) {
  const meta = freshnessMeta(status);
  return (
    <span
      title={meta.hint}
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full border px-[0.6em] py-[0.08em] text-[0.68em] font-medium leading-[1.5]",
        TONE_CLASSES[meta.tone],
        className,
      )}
    >
      {meta.label}
    </span>
  );
}

function MetaItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[0.86em] font-semibold uppercase tracking-[0.12em] text-subtle">{label}</dt>
      <dd className="mt-0.5 font-medium text-ink">{value}</dd>
    </div>
  );
}

function MissingPanel({ missing }: { missing: ReportMissing[] }) {
  const pending = missing.filter((m) => m.status === "Pending Update");
  const unavailable = missing.filter((m) => m.status !== "Pending Update");
  const ordered = [...pending, ...unavailable];
  const required = missing.filter((m) => m.required_for_final).length;
  if (ordered.length === 0) return null;
  return (
    <section id="missing-inputs" className="scroll-mt-32 border-b border-line bg-warn-soft/40 px-5 py-5 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[0.76em] font-semibold uppercase tracking-[0.14em] text-muted">
          Inputs not included in this edition
        </h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {pending.length > 0 && (
            <span className="rounded-full border border-warn/25 bg-warn-soft px-2 py-[0.1em] text-[0.68em] font-medium text-warn">
              {pending.length} pending
            </span>
          )}
          {unavailable.length > 0 && (
            <span className="rounded-full border border-line bg-surface px-2 py-[0.1em] text-[0.68em] font-medium text-muted">
              {unavailable.length} unavailable
            </span>
          )}
          {required > 0 && (
            <span className="rounded-full border border-neg/25 bg-neg-soft px-2 py-[0.1em] text-[0.68em] font-medium text-neg">
              {required} required for final
            </span>
          )}
        </div>
      </div>
      <p className="mt-2 max-w-3xl text-[0.84em] leading-relaxed text-muted">
        AlphaDesk never estimates a missing input. Each item below was not available when this edition
        was assembled and is shown as Pending Update or Unavailable in the relevant section.
      </p>
      <ul className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
        {ordered.map((m) => (
          <li key={m.key} className="flex gap-2.5 rounded-xl border border-line bg-surface px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[0.84em] font-semibold text-ink">{m.label}</span>
                <FreshnessChip status={m.status} />
                {m.required_for_final && (
                  <span className="text-[0.64em] font-medium uppercase tracking-[0.08em] text-neg">
                    Required for final
                  </span>
                )}
              </div>
              {m.detail && <p className="mt-1 text-[0.76em] leading-relaxed text-muted">{m.detail}</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SectionView({ sec }: { sec: ReportSection }) {
  if (sec.number === 1 || sec.id === "cover") {
    return (
      <section id={sec.id} className="scroll-mt-32">
        {sec.kicker && (
          <div className="mb-3 text-[0.66em] font-semibold uppercase tracking-[0.16em] text-brand">{sec.kicker}</div>
        )}
        <ReportSectionBlocks blocks={sec.blocks} />
        {sec.sources && sec.sources.length > 0 && (
          <div className="mt-4 border-t border-line/80 pt-2 text-[0.66em] leading-relaxed text-subtle">
            <span className="font-semibold uppercase tracking-[0.1em]">Sources</span> · {sec.sources.join(" · ")}
          </div>
        )}
      </section>
    );
  }
  const hasMissing = Array.isArray(sec.missing) && sec.missing.length > 0;
  return (
    <section id={sec.id} className="scroll-mt-32">
      <header className="mb-4 border-b border-line pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[0.66em] font-semibold uppercase tracking-[0.16em] text-brand">
            {String(sec.number).padStart(2, "0")}
            {sec.kicker ? <> · {sec.kicker}</> : null}
          </div>
          {hasMissing && (
            <span className="text-[0.68em] font-medium text-warn">
              Not included: {(sec.missing ?? []).join(" · ")}
            </span>
          )}
        </div>
        <h2 className="mt-1.5 font-serif text-[1.72em] leading-[1.08] tracking-tight text-ink">{sec.title}</h2>
        {sec.summary && <p className="mt-2 max-w-3xl text-[0.92em] leading-relaxed text-muted">{sec.summary}</p>}
      </header>
      <ReportSectionBlocks blocks={sec.blocks} />
      {sec.sources && sec.sources.length > 0 && (
        <div className="mt-4 border-t border-line/80 pt-2 text-[0.66em] leading-relaxed text-subtle">
          <span className="font-semibold uppercase tracking-[0.1em]">Sources</span> · {sec.sources.join(" · ")}
        </div>
      )}
    </section>
  );
}

export default async function ReportReaderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) notFound();

  const db = configuredDbStatus();
  if (!db.connected) {
    return (
      <>
        <Link
          href="/reports"
          className="mb-5 inline-flex items-center gap-1.5 text-[12px] font-medium text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> All reports
        </Link>
        <DbDisconnected db={db} />
      </>
    );
  }

  const payload = await getReportById(numericId).catch((err: unknown): Error => (err instanceof Error ? err : new Error(String(err))));
  if (payload instanceof Error) {
    return (
      <>
        <Link
          href="/reports"
          className="mb-5 inline-flex items-center gap-1.5 text-[12px] font-medium text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> All reports
        </Link>
        <DbDisconnected db={{ configured: true, connected: false, error: payload.message }} />
      </>
    );
  }
  if (!payload) notFound();
  const { report: r, revisions, newer, older } = payload;
  const tm = reportTypeMeta(r.report_type);
  const statusMeta = reportStatusMeta(r.status);

  return (
    <>
      {/* Sticky reader toolbar (hidden on print) */}
      <div className="no-print sticky top-16 z-30 -mx-4 mb-5 border-b border-line bg-bg/90 px-4 py-2.5 backdrop-blur-xl sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="mx-auto flex max-w-[1320px] flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <Link
              href="/reports"
              className="focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-muted transition-colors hover:bg-surface-muted hover:text-ink"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Reports
            </Link>
            <span className="hidden truncate text-[12px] font-medium text-muted sm:inline">
              {r.slot_label}
            </span>
            <span title={statusMeta.hint} className="shrink-0">
              <StatusChip status={r.status} />
            </span>
          </div>
          <ReportReaderControls reportId={r.report_id} title={r.title} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_236px]">
        <div className="min-w-0">
          {/* Mobile / tablet contents */}
          <details className="no-print card mb-5 px-4 py-3 xl:hidden">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-[12.5px] font-semibold text-ink">
              <ListTree className="h-4 w-4 text-brand" aria-hidden />
              Contents · {r.sections.length} sections
              <span className="ml-auto text-[11px] font-normal text-subtle">Tap to open</span>
            </summary>
            <ol className="mt-3 grid grid-cols-1 gap-1.5 border-t border-line pt-3 sm:grid-cols-2">
              {r.sections.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} className="flex gap-2 text-[12px] text-muted hover:text-ink">
                    <span className="w-4 shrink-0 text-right tabular-nums text-subtle">{s.number}</span>
                    <span>{s.title}</span>
                  </a>
                </li>
              ))}
              {r.missing_inputs.length > 0 && (
                <li>
                  <a href="#missing-inputs" className="flex gap-2 text-[12px] font-medium text-warn hover:underline">
                    <span className="w-4 shrink-0 text-right tabular-nums">!</span>
                    <span>Inputs not included ({r.missing_inputs.length})</span>
                  </a>
                </li>
              )}
            </ol>
          </details>

          <article id="report-article" className="report-article card overflow-hidden">
            {/* Article masthead */}
            <header className="border-b-2 border-line px-5 pb-6 pt-6 sm:px-8 sm:pt-8">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3 text-[0.64em] font-semibold uppercase tracking-[0.18em] text-subtle">
                <span className="text-brand">AlphaDesk · Automated Market Report</span>
                <span>{r.slot_label}</span>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2">
                {tm.label !== statusMeta.label && (
                  <span className="text-[0.66em] font-semibold uppercase tracking-[0.16em] text-muted">{tm.label}</span>
                )}
                <StatusChip status={r.status} />
                <span className="rounded-full border border-line bg-surface-2 px-2.5 py-[0.18em] text-[0.68em] font-medium text-muted">
                  {r.revision > 1 ? `Revision ${r.revision}` : "First edition"}
                </span>
                <span className="rounded-full border border-line bg-surface-2 px-2.5 py-[0.18em] text-[0.68em] font-medium text-muted">
                  {r.formula_version}
                </span>
              </div>

              <h1 className="mt-3 font-serif text-[2.45em] leading-[1.02] tracking-tight text-ink sm:text-[2.75em]">
                {r.title}
              </h1>
              {r.subtitle && <p className="mt-3 max-w-3xl text-[1em] leading-relaxed text-muted">{r.subtitle}</p>}

              <dl className="mt-5 grid grid-cols-1 gap-x-6 gap-y-3 border-t border-line pt-4 text-[0.76em] sm:grid-cols-2 lg:grid-cols-4">
                <MetaItem label="Report date" value={fmtReportDate(r.report_date)} />
                <MetaItem
                  label={r.report_type === "MORNING" ? "Reference session (prior close)" : "Reference session"}
                  value={r.reference_session ? fmtReportDate(r.reference_session) : "—"}
                />
                <MetaItem label="Generated" value={fmtReportStamp(r.generated_at)} />
                <MetaItem
                  label="Length"
                  value={`${fmtNum(r.word_count, 0)} words · ${r.reading_minutes} min read`}
                />
              </dl>
            </header>

            {/* Missing inputs disclosure */}
            <MissingPanel missing={r.missing_inputs} />

            {/* Sections */}
            <div className="space-y-10 px-5 py-7 sm:px-8 sm:py-9">
              {r.sections.length === 0 ? (
                <p className="text-[0.92em] text-muted">This edition has no stored sections.</p>
              ) : (
                r.sections.map((sec) => <SectionView key={`${sec.id}-${sec.number}`} sec={sec} />)
              )}
            </div>

            {/* Revisions + colophon */}
            <footer className="border-t border-line bg-surface-2 px-5 py-6 sm:px-8">
              {revisions.length > 1 && (
                <div className="mb-5">
                  <h3 className="text-[0.72em] font-semibold uppercase tracking-[0.14em] text-muted">
                    Revisions of this edition
                  </h3>
                  <ul className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {revisions.map((rev) => {
                      const current = rev.report_id === r.report_id;
                      return (
                        <li key={rev.report_id}>
                          <Link
                            href={`/reports/${rev.report_id}`}
                            aria-current={current ? "page" : undefined}
                            className={cn(
                              "flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border px-3 py-2 text-[0.8em] transition-colors",
                              current
                                ? "border-ink/30 bg-surface text-ink"
                                : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink",
                            )}
                          >
                            <span className="font-semibold text-ink">Rev {rev.revision}</span>
                            {rev.is_latest && (
                              <span className="rounded-full border border-pos/25 bg-pos-soft px-1.5 py-px text-[0.8em] font-medium text-pos">
                                latest
                              </span>
                            )}
                            <span>{reportStatusMeta(rev.status).label}</span>
                            <span className="text-subtle">· {fmtReportStamp(rev.generated_at)}</span>
                            {current && <span className="ml-auto text-[0.86em] font-medium text-brand">reading</span>}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-2 text-[0.72em] leading-relaxed text-subtle">
                    Each revision is an immutable snapshot. A new revision is stored only when the
                    underlying data changes; regenerating the same content is a no-op.
                  </p>
                </div>
              )}
              <div className="flex items-start gap-2.5 text-[0.72em] leading-relaxed text-subtle">
                <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                <p>
                  <span className="font-medium text-muted">Deterministic assembly — {r.formula_version}.</span>{" "}
                  Every number in this report is sourced from a stored dataset or calculated by code;
                  no language model wrote or summarised it. Headlines are external link-outs only —
                  AlphaDesk does not reproduce article text. Personal research use only, not investment
                  advice. Content hash <span className="font-mono text-[0.92em]">{r.content_hash.slice(0, 12)}</span>.
                </p>
              </div>
            </footer>
          </article>

          {/* Adjacent editions */}
          {(newer || older) && (
            <nav aria-label="Adjacent editions" className="no-print mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {newer ? (
                <Link
                  href={`/reports/${newer.report_id}`}
                  className="card group flex items-start gap-3 p-4 transition-colors hover:border-line-strong"
                >
                  <ChevronLeft className="mt-0.5 h-4 w-4 shrink-0 text-subtle transition-transform group-hover:-translate-x-0.5 group-hover:text-ink" aria-hidden />
                  <div className="min-w-0">
                    <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">Newer edition</div>
                    <div className="mt-0.5 truncate text-[13px] font-medium text-ink">{newer.title}</div>
                    <div className="text-[11px] text-subtle">{newer.slot_label}</div>
                  </div>
                </Link>
              ) : (
                <span />
              )}
              {older && (
                <Link
                  href={`/reports/${older.report_id}`}
                  className="card group flex items-start justify-end gap-3 p-4 text-right transition-colors hover:border-line-strong sm:col-start-2"
                >
                  <div className="min-w-0">
                    <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">Older edition</div>
                    <div className="mt-0.5 truncate text-[13px] font-medium text-ink">{older.title}</div>
                    <div className="text-[11px] text-subtle">{older.slot_label}</div>
                  </div>
                  <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-ink" aria-hidden />
                </Link>
              )}
            </nav>
          )}

          <div className="no-print mt-5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-subtle">
            <Link href="/reports" className="inline-flex items-center gap-1.5 font-medium text-muted transition-colors hover:text-ink">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to all reports
            </Link>
            <span>
              Reader tip: use <span className="font-medium text-muted">White / Black</span>,{" "}
              <span className="font-medium text-muted">A− / A+</span> and{" "}
              <span className="font-medium text-muted">PDF</span> / <span className="font-medium text-muted">Share</span> above.
            </span>
          </div>
        </div>

        {/* Desktop rail */}
        <aside className="no-print hidden xl:block">
          <div className="sticky top-32 space-y-4">
            <div className="card p-4">
              <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">In this edition</div>
              <ol className="mt-2.5 space-y-1.5">
                {r.sections.map((s) => (
                  <li key={s.id}>
                    <a href={`#${s.id}`} className="flex gap-2 text-[12px] leading-snug text-muted transition-colors hover:text-ink">
                      <span className="w-4 shrink-0 text-right tabular-nums text-subtle">{s.number}</span>
                      <span>{s.title}</span>
                    </a>
                  </li>
                ))}
              </ol>
              {r.missing_inputs.length > 0 && (
                <a
                  href="#missing-inputs"
                  className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-3 text-[11.5px] font-medium text-warn hover:underline"
                >
                  Inputs not included <span className="tabular-nums">{r.missing_inputs.length}</span>
                </a>
              )}
            </div>
            <div className="card p-4 text-[11.5px] leading-relaxed text-muted">
              <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">This issue</div>
              <dl className="mt-2 space-y-1.5">
                <div className="flex justify-between gap-2">
                  <dt className="text-subtle">Slot</dt>
                  <dd className="text-right font-medium text-ink">{r.slot_label}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-subtle">Status</dt>
                  <dd className="text-right font-medium text-ink">{statusMeta.label}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-subtle">Revision</dt>
                  <dd className="text-right font-medium tabular-nums text-ink">{r.revision}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-subtle">Inputs listed</dt>
                  <dd className="text-right font-medium tabular-nums text-ink">{r.missing_inputs.length}</dd>
                </div>
              </dl>
              <Link
                href="/reports"
                className="mt-3 inline-flex items-center gap-1.5 border-t border-line pt-3 text-[11.5px] font-medium text-brand hover:text-brand-strong"
              >
                All reports <ArrowRight className="h-3 w-3" aria-hidden />
              </Link>
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}
