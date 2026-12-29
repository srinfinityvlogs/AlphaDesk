import Link from "next/link";
import { ArrowRight, ArrowUpRight, CalendarClock, FileText, ShieldCheck } from "lucide-react";
import { configuredDbStatus } from "@/lib/db";
import {
  getReportArchive,
  isReportType,
  type ReportListItem,
  type ReportType,
} from "@/lib/reports-server";
import {
  fmtReportDate,
  fmtReportDay,
  fmtReportStamp,
  reportStatusMeta,
  resolveEditionType,
} from "@/lib/reports";
import { cn, fmtNum, fmtPct } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";

export const dynamic = "force-dynamic";

export const metadata = { title: "Reports" };

type SP = Record<string, string | string[] | undefined>;

function signedCr(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
  const num = Number(n);
  const sign = num > 0 ? "+" : num < 0 ? "-" : "";
  return `${sign}₹${Math.abs(num).toLocaleString("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Cr`;
}

function StatusBadge({ status, className }: { status: string; className?: string }) {
  const meta = reportStatusMeta(status);
  return (
    <span title={meta.hint} className={className}>
      <Badge tone={meta.tone} dot>
        {meta.label}
      </Badge>
    </span>
  );
}

function CoverCell({
  label,
  value,
  delta,
  sub,
  tone,
}: {
  label: string;
  value: string;
  delta?: string | null;
  sub?: string | null;
  tone?: "pos" | "neg" | "neutral";
}) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">{label}</div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
        <span
          className={cn(
            "text-[19px] font-semibold leading-none tracking-tight tabular-nums",
            tone === "pos" ? "text-pos" : tone === "neg" ? "text-neg" : "text-ink",
          )}
        >
          {value}
        </span>
        {delta && (
          <span
            className={cn(
              "text-[12px] font-medium tabular-nums",
              delta.trim().startsWith("-") ? "text-neg" : delta.trim().startsWith("+") ? "text-pos" : "text-muted",
            )}
          >
            {delta}
          </span>
        )}
      </div>
      {sub && <div className="mt-1 truncate text-[10.5px] text-subtle">{sub}</div>}
    </div>
  );
}

function CoverGrid({ r }: { r: ReportListItem }) {
  const c = r.cover;
  const refDay = c.reference_session ? fmtReportDay(c.reference_session, true) : null;
  return (
    <div className="grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
      <CoverCell
        label="Nifty 50"
        value={c.nifty_close === null || c.nifty_close === undefined ? "—" : fmtNum(c.nifty_close, 2)}
        delta={c.nifty_pct === null || c.nifty_pct === undefined ? null : fmtPct(c.nifty_pct)}
        sub={c.nifty_is_prelim ? "Yahoo prelim close" : refDay ? `Close · ${refDay}` : null}
      />
      <CoverCell
        label="Nifty Bank"
        value={c.bank_nifty_close === null || c.bank_nifty_close === undefined ? "—" : fmtNum(c.bank_nifty_close, 2)}
        delta={c.bank_nifty_pct === null || c.bank_nifty_pct === undefined ? null : fmtPct(c.bank_nifty_pct)}
        sub={c.bank_nifty_is_prelim ? "Yahoo prelim close" : refDay ? `Close · ${refDay}` : null}
      />
      <CoverCell
        label="India VIX"
        value={c.vix === null || c.vix === undefined ? "—" : fmtNum(c.vix, 2)}
        delta={c.vix_pct === null || c.vix_pct === undefined ? null : fmtPct(c.vix_pct)}
        sub={refDay ? `Close · ${refDay}` : null}
      />
      {(c.breadth_label || c.regime_label) && (
        <CoverCell
          label="Breadth · Regime"
          value={c.breadth_label ?? "—"}
          sub={c.regime_label ?? null}
        />
      )}
      <CoverCell
        label="FII cash net"
        value={signedCr(c.fii_net_cr)}
        tone={c.fii_net_cr === null || c.fii_net_cr === undefined ? "neutral" : c.fii_net_cr < 0 ? "neg" : "pos"}
        sub="Provisional NSE cash"
      />
      <CoverCell
        label="DII cash net"
        value={signedCr(c.dii_net_cr)}
        tone={c.dii_net_cr === null || c.dii_net_cr === undefined ? "neutral" : c.dii_net_cr < 0 ? "neg" : "pos"}
        sub="Provisional NSE cash"
      />
    </div>
  );
}

function MissingChips({ r }: { r: ReportListItem }) {
  if (r.missing_total === 0) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-pos">
        <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
        Every input stored at generation
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-[11px] text-subtle">
      {r.missing_pending > 0 && (
        <Badge tone="warn">
          {r.missing_pending} pending
        </Badge>
      )}
      {r.missing_unavailable > 0 && (
        <Badge tone="neutral">
          {r.missing_unavailable} unavailable
        </Badge>
      )}
      <span>inputs listed in the edition</span>
    </span>
  );
}

function RecentCard({ r }: { r: ReportListItem }) {
  const c = r.cover;
  return (
    <Link
      href={`/reports/${r.report_id}`}
      className="card group flex flex-col p-5 transition-colors hover:border-line-strong"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-brand">
          {r.slot_label}
        </span>
        <StatusBadge status={r.status} />
      </div>
      <div className="mt-3 text-[11px] font-medium text-subtle">
        {fmtReportDate(r.report_date)} · {r.report_type === "MORNING" ? "Pre-market" : "Post-market"}
      </div>
      <h3 className="mt-1.5 font-serif text-[21px] leading-[1.12] tracking-tight text-ink transition-colors group-hover:text-brand">
        {r.title}
      </h3>
      <div className="mt-3 flex flex-1 flex-col justify-end">
        <div className="grid grid-cols-2 gap-3 border-t border-line pt-3">
          <div>
            <div className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-subtle">Nifty 50</div>
            <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5">
              <span className="text-[15px] font-semibold tabular-nums text-ink">
                {c.nifty_close === null || c.nifty_close === undefined ? "—" : fmtNum(c.nifty_close, 2)}
              </span>
              {c.nifty_pct !== null && c.nifty_pct !== undefined && (
                <span
                  className={cn(
                    "text-[11.5px] font-medium tabular-nums",
                    c.nifty_pct < 0 ? "text-neg" : "text-pos",
                  )}
                >
                  {fmtPct(c.nifty_pct)}
                </span>
              )}
            </div>
          </div>
          <div>
            <div className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-subtle">
              {r.missing_total > 0 ? "Inputs not included" : "Reading time"}
            </div>
            <div className="mt-0.5 text-[13px] font-medium tabular-nums text-ink">
              {r.missing_total > 0
                ? `${r.missing_pending} pending · ${r.missing_unavailable} unavailable`
                : `${r.reading_minutes} min read`}
            </div>
          </div>
        </div>
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-[11px] text-subtle">
        <span>
          {r.revision > 1 ? `Revision ${r.revision}` : "First edition"} · {fmtNum(r.word_count, 0)} words
        </span>
        <span className="inline-flex items-center gap-1 font-medium text-muted transition-colors group-hover:text-ink">
          Read <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
        </span>
      </div>
    </Link>
  );
}

function ArchiveRow({ r }: { r: ReportListItem }) {
  const d = new Date(`${r.report_date}T12:00:00+05:30`);
  const day = Number.isNaN(d.getTime())
    ? "—"
    : new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit" }).format(d);
  const mon = Number.isNaN(d.getTime())
    ? ""
    : new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", month: "short", year: "numeric" }).format(d);
  const wd = Number.isNaN(d.getTime())
    ? ""
    : new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short" }).format(d);
  return (
    <li>
      <Link href={`/reports/${r.report_id}`} className="group flex items-start gap-4 px-5 py-4 transition-colors hover:bg-surface-2 sm:gap-5">
        <div className="w-14 shrink-0 text-center sm:w-16">
          <div className="font-serif text-[30px] leading-none tracking-tight text-ink">{day}</div>
          <div className="mt-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">{mon}</div>
          <div className="text-[10px] text-subtle">{wd}</div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] font-semibold uppercase tracking-[0.13em] text-brand">
            <span>{r.slot_label}</span>
            {r.revision > 1 && (
              <span className="rounded-full border border-line px-1.5 py-px text-[9px] font-medium tracking-wide text-muted">
                REV {r.revision}
              </span>
            )}
          </div>
          <h3 className="mt-1 text-[15.5px] font-semibold leading-snug tracking-tight text-ink transition-colors group-hover:text-brand sm:text-[16.5px]">
            {r.title}
          </h3>
          {r.subtitle && (
            <p className="mt-1 line-clamp-1 text-[12px] text-muted">{r.subtitle}</p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-subtle">
            <span className="tabular-nums">
              Nifty {r.cover.nifty_close === null || r.cover.nifty_close === undefined ? "—" : fmtNum(r.cover.nifty_close, 2)}
              {r.cover.nifty_pct !== null && r.cover.nifty_pct !== undefined && (
                <span className={cn("ml-1 font-medium", r.cover.nifty_pct < 0 ? "text-neg" : "text-pos")}>
                  {fmtPct(r.cover.nifty_pct)}
                </span>
              )}
            </span>
            <span>· {r.reading_minutes} min read</span>
            {r.missing_total > 0 && (
              <span>
                · {r.missing_pending} pending / {r.missing_unavailable} unavailable
              </span>
            )}
            <span>· Generated {fmtReportStamp(r.generated_at)}</span>
          </div>
        </div>
        <div className="hidden shrink-0 flex-col items-end gap-2 sm:flex">
          <StatusBadge status={r.status} />
          <ArrowRight className="h-4 w-4 text-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-ink" aria-hidden />
        </div>
      </Link>
    </li>
  );
}

const FILTERS: Array<{ key: "ALL" | ReportType; label: string; param?: string }> = [
  { key: "ALL", label: "All editions" },
  { key: "MORNING", label: "8AM", param: "8am" },
  { key: "FINAL", label: "Full Day", param: "full-day" },
  { key: "WEEKLY", label: "Weekly", param: "weekly" },
  { key: "PRELIM", label: "Preliminary", param: "prelim" },
];

export default async function ReportsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const rawType = Array.isArray(sp.type) ? sp.type[0] : sp.type;
  const resolved = resolveEditionType(rawType) ?? (rawType ?? "").toUpperCase();
  const activeType: ReportType | null = isReportType(resolved) ? resolved : null;
  const pick = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const q = pick(sp.q).trim();
  const from = pick(sp.from).trim();
  const to = pick(sp.to).trim();
  const hasFilters = Boolean(q || from || to);
  const filterHref = (param?: string) => {
    const params = new URLSearchParams();
    if (param) params.set("type", param);
    if (q) params.set("q", q);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    const qs = params.toString();
    return qs ? `/reports?${qs}` : "/reports";
  };

  const db = configuredDbStatus();
  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Automated reports"
          title="Reports"
          description="Holiday-aware morning and post-market editions assembled deterministically from stored data."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  const archive = await getReportArchive(activeType, { q, from, to }).catch((err: unknown): Error => (err instanceof Error ? err : new Error(String(err))));
  if (archive instanceof Error) {
    return (
      <>
        <PageHeader
          eyebrow="Automated reports"
          title="Reports"
          description="Holiday-aware morning and post-market editions assembled deterministically from stored data."
        />
        <DbDisconnected db={{ configured: true, connected: false, error: archive.message }} />
      </>
    );
  }
  const reports = archive.reports;
  const hero = reports[0] ?? null;
  const recent = reports.slice(1, 5);

  return (
    <>
      {/* Masthead */}
      <header className="mb-7 border-b-2 border-line pb-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-subtle">
          <span className="text-brand">AlphaDesk · Automated Reports · report_v1.0</span>
          <span className="inline-flex items-center gap-1.5">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden />
            8AM · Full Day · Weekly
          </span>
        </div>
        <div className="mt-4 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0 max-w-3xl">
            <h1 className="font-serif text-[48px] leading-[0.95] tracking-tight text-ink sm:text-[60px]">Reports</h1>
            <p className="mt-3 text-[14px] leading-relaxed text-muted">
              An 8AM pre-market brief before the bell, a Full Day edition verified at 20:00 IST
              (with a 16:15 preliminary read), and a Weekly wrap of the trading week. Each edition is built
              deterministically from stored data with every number labelled Sourced or Calculated.
              Inputs not stored at generation time are listed as Pending Update or Unavailable, never
              estimated.
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-start gap-2 md:items-end">
            <FreshnessBadge status={archive.freshness?.status} />
            <span className="text-[11px] text-subtle">
              {archive.freshness?.last_success_at
                ? `Last generated ${archive.freshness.last_success_at} IST`
                : "Freshness updates after the first edition"}
            </span>
            <div className="flex flex-wrap gap-1.5 text-[10px] font-medium text-subtle md:justify-end">
              <span className="rounded-md border border-line bg-surface px-2 py-1">No LLM narrative</span>
              <span className="rounded-md border border-line bg-surface px-2 py-1">Immutable revisions</span>
              <span className="rounded-md border border-line bg-surface px-2 py-1">PDF download</span>
            </div>
          </div>
        </div>
      </header>

      {reports.length === 0 ? (
        <Panel>
          <EmptyState
            icon={FileText}
            title={activeType ? "No editions of this type yet" : "No editions generated yet"}
            message={
              <>
                <p>
                  Reports are produced by the Python engine and stored in the{" "}
                  <code className="rounded bg-surface-muted px-1 text-[11px]">reports</code> table. Once an
                  edition exists it appears here automatically — nothing is fabricated in the meantime.
                </p>
                {!activeType && (
                  <pre className="mx-auto mt-3 w-fit max-w-full overflow-x-auto rounded-lg bg-surface-muted px-3 py-2 text-left text-[11px] leading-relaxed text-ink">
{`cd engine
.venv/bin/alphadesk generate-report --type 8am
.venv/bin/alphadesk generate-report --type full-day
.venv/bin/alphadesk generate-report --type weekly`}
                  </pre>
                )}
                {activeType && (
                  <p className="mt-3">
                    <Link href="/reports" className="font-medium text-brand underline decoration-line underline-offset-2">
                      Show all editions
                    </Link>
                  </p>
                )}
              </>
            }
          />
        </Panel>
      ) : (
        <>
          {/* Hero edition */}
          {hero && <HeroEdition r={hero} />}

          {/* Recent 4 */}
          {recent.length > 0 && (
            <section className="mt-8">
              <div className="mb-3 flex items-baseline justify-between gap-3">
                <h2 className="font-serif text-[26px] tracking-tight text-ink">Recent editions</h2>
                <span className="text-[11px] text-subtle">Next {recent.length} after the cover edition</span>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {recent.map((r) => (
                  <RecentCard key={r.report_id} r={r} />
                ))}
              </div>
            </section>
          )}

          {/* Archive list */}
          <section className="mt-9">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="font-serif text-[26px] tracking-tight text-ink">Archive</h2>
                <p className="mt-0.5 text-[12px] text-muted">
                  Latest revision of every edition, newest first. Older revisions stay readable from each reader page.
                </p>
              </div>
              <nav aria-label="Filter reports by edition" className="flex flex-wrap items-center gap-1.5">
                {FILTERS.map((f) => {
                  const active = f.key === "ALL" ? activeType === null : activeType === f.key;
                  const count = archive.counts[f.key] ?? 0;
                  return (
                    <Link
                      key={f.key}
                      href={filterHref(f.param)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors",
                        active
                          ? "border-ink bg-ink text-bg"
                          : "border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink",
                      )}
                    >
                      {f.label}
                      <span className={cn("text-[10px] tabular-nums", active ? "opacity-80" : "text-subtle")}>{count}</span>
                    </Link>
                  );
                })}
              </nav>
            </div>
            <form method="get" action="/reports" className="mb-3 flex flex-wrap items-end gap-2">
              {activeType && (
                <input type="hidden" name="type" value={FILTERS.find((f) => f.key === activeType)?.param ?? activeType} />
              )}
              <label className="flex flex-col gap-1 text-[11px] font-medium text-muted">
                Search
                <input
                  type="search" name="q" defaultValue={q} placeholder="Title or date…"
                  className="focus-ring w-52 rounded-lg border border-line bg-surface px-3 py-1.5 text-[12.5px] text-ink"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-medium text-muted">
                From
                <input type="date" name="from" defaultValue={from}
                  className="focus-ring rounded-lg border border-line bg-surface px-3 py-1.5 text-[12.5px] text-ink" />
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-medium text-muted">
                To
                <input type="date" name="to" defaultValue={to}
                  className="focus-ring rounded-lg border border-line bg-surface px-3 py-1.5 text-[12.5px] text-ink" />
              </label>
              <button type="submit"
                className="focus-ring rounded-full border border-line bg-surface px-4 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-surface-muted">
                Filter
              </button>
              {hasFilters && (
                <Link href={filterHref(FILTERS.find((f) => f.key === activeType)?.param)}
                  className="text-[12px] font-medium text-brand hover:underline">
                  Clear search/dates
                </Link>
              )}
              <span className="ml-auto text-[11px] text-subtle">{reports.length} edition{reports.length === 1 ? "" : "s"}</span>
            </form>
            <Panel className="overflow-hidden">
              {reports.length === 0 ? (
                <EmptyState
                  title="No editions match this filter"
                  message="Pick another edition type or show all editions."
                />
              ) : (
                <ol className="divide-y divide-line">
                  {reports.map((r) => (
                    <ArchiveRow key={r.report_id} r={r} />
                  ))}
                </ol>
              )}
            </Panel>
          </section>
        </>
      )}

      {/* How reports work */}
      <section className="mt-9 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel className="p-5">
          <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-brand">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden /> Schedule
          </div>
          <h3 className="mt-2 text-[14.5px] font-semibold tracking-tight text-ink">Editions, holiday-aware</h3>
          <ul className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-muted">
            <li><span className="font-medium text-ink">08:30 IST · 8AM pre-market</span> — covers the upcoming trading day using the prior completed session, global closes and calendars.</li>
            <li><span className="font-medium text-ink">16:15 IST · Preliminary</span> — first post-close read. Official EOD inputs not yet published stay Pending Update.</li>
            <li><span className="font-medium text-ink">20:00 IST · Full Day</span> — Full Day Verified when every required input is stored; otherwise Full Day — Inputs Pending.</li>
            <li><span className="font-medium text-ink">Saturday · Weekly wrap</span> — the trading week in review: index moves, breadth, sector rotation, flows, week ahead.</li>
            <li>Weekends and NSE holidays are skipped cleanly (no empty issues).</li>
          </ul>
        </Panel>
        <Panel className="p-5">
          <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-brand">
            <FileText className="h-3.5 w-3.5" aria-hidden /> Assembly
          </div>
          <h3 className="mt-2 text-[14.5px] font-semibold tracking-tight text-ink">Deterministic, not AI-written</h3>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            Every sentence is generated by code from stored Postgres tables, Yahoo Finance daily closes
            for global instruments, and RSS headlines as external link-outs only. There is no language
            model in the loop, so the same stored data always produces the same edition. Company
            commentary, deal values and GIFT Nifty are left unavailable rather than invented.
          </p>
        </Panel>
        <Panel className="p-5">
          <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-brand">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Integrity
          </div>
          <h3 className="mt-2 text-[14.5px] font-semibold tracking-tight text-ink">Immutable snapshots, honest gaps</h3>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            A published issue never changes underneath you. Regenerating identical content is a no-op;
            revised data creates a new numbered revision while older ones remain readable. Every
            edition lists its missing inputs and attributes each dataset it used. Telegram/email delivery
            (alphadesk deliver-report) announces each edition; PDF download on every reader page.
          </p>
        </Panel>
      </section>
    </>
  );
}

function HeroEdition({ r }: { r: ReportListItem }) {
  const generated = fmtReportStamp(r.generated_at);
  return (
    <Panel className="overflow-hidden">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.42fr)_minmax(0,1fr)]">
        <div className="flex flex-col p-5 sm:p-7">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-brand">
              Cover edition
            </span>
            <span className="text-[11px] text-subtle">· {r.slot_label}</span>
            <StatusBadge status={r.status} />
            {r.revision > 1 && <Badge tone="neutral">Revision {r.revision}</Badge>}
          </div>
          <h2 className="mt-3 font-serif text-[32px] leading-[1.04] tracking-tight text-ink sm:text-[40px]">
            {r.title}
          </h2>
          {r.subtitle && <p className="mt-3 max-w-2xl text-[13.5px] leading-relaxed text-muted">{r.subtitle}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-subtle">
            <span className="font-medium text-muted">{fmtReportDate(r.report_date)}</span>
            <span>·</span>
            <span>
              Reference session{" "}
              <span className="font-medium text-muted">
                {r.reference_session ? fmtReportDate(r.reference_session, { weekday: false, short: true }) : "—"}
              </span>
            </span>
            <span>·</span>
            <span>{r.reading_minutes} min read</span>
            <span>·</span>
            <span>Generated {generated}</span>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link
              href={`/reports/${r.report_id}`}
              className="focus-ring inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2.5 text-[13px] font-medium text-bg transition-opacity hover:opacity-90"
            >
              Read the edition <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <MissingChips r={r} />
          </div>
          <dl className="mt-5 grid grid-cols-3 gap-3 border-t border-line pt-4 text-[11px]">
            <div>
              <dt className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-subtle">Sections</dt>
              <dd className="mt-0.5 font-medium tabular-nums text-ink">10</dd>
            </div>
            <div>
              <dt className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-subtle">Words</dt>
              <dd className="mt-0.5 font-medium tabular-nums text-ink">{fmtNum(r.word_count, 0)}</dd>
            </div>
            <div>
              <dt className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-subtle">Formula</dt>
              <dd className="mt-0.5 font-medium text-ink">{r.formula_version}</dd>
            </div>
          </dl>
        </div>
        <div className="border-t border-line bg-surface-2 p-5 sm:p-6 lg:border-l lg:border-t-0">
          <PanelHeader
            title="At a glance"
            eyebrow="Cover metrics"
            className="mb-4 border-b-0 p-0"
            right={<FreshnessBadge status={archiveFreshnessFor(r)} />}
          />
          <CoverGrid r={r} />
          <p className="mt-4 border-t border-line pt-3 text-[10.5px] leading-relaxed text-subtle">
            Index closes are Sourced from NSE EOD (or marked as Yahoo preliminary when shown in a
            preliminary edition). FII/DII cash is provisional NSE cash and never added to NSDL FPI flows.
          </p>
        </div>
      </div>
    </Panel>
  );
}

/** Block-level status shown on the hero cover: verified final / preliminary / morning. */
function archiveFreshnessFor(r: ReportListItem): string {
  if (r.status === "FINAL_VERIFIED" || r.status === "MORNING") return r.missing_pending > 0 ? "Latest Available" : "Current";
  if (r.status === "FINAL_PARTIAL") return "Latest Available";
  return r.missing_pending > 0 ? "Latest Available" : "Current";
}
