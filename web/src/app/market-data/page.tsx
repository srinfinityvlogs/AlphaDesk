import Link from "next/link";
import { BookOpen, Database, Info, ShieldAlert } from "lucide-react";
import { configuredDbStatus } from "@/lib/db";
import { getFreshnessMap } from "@/lib/queries";
import { cn, fmtDateIN, fmtIstStamp } from "@/lib/format";
import {
  RESEARCH_TABS,
  fmtMb,
  isResearchTab,
  type ResearchFreshnessDetails,
  type ResearchTab,
} from "@/lib/research";
import {
  getComebacks,
  getDataPointDays,
  getMultibaggers,
  getThemes,
} from "@/lib/research-server";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { Callout, DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import {
  ComebacksViewLazy as ComebacksView,
  DataPointsPanelLazy as DataPointsPanel,
  MultibaggersViewLazy as MultibaggersView,
} from "@/components/research/StudyViewsLazy";
import { ThemesView } from "@/components/research/ThemesView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Market Data" };

type SP = Record<string, string | string[] | undefined>;

function firstParam(v: string | string[] | undefined): string | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

function StudyNotReady({ tabLabel }: { tabLabel: string }) {
  return (
    <Panel>
      <EmptyState
        icon={Database}
        title={`${tabLabel} study has not been generated yet`}
        message={
          <>
            The 20-year studies are computed on the Mac from the local Parquet archive. Run{" "}
            <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px]">.venv/bin/alphadesk backfill-history</code>{" "}
            once (one-time 20Y ZSTD Parquet download, local only), then{" "}
            <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px]">.venv/bin/alphadesk run-studies</code>{" "}
            to persist the snapshots in Postgres.
          </>
        }
      />
    </Panel>
  );
}

export default async function MarketDataPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const rawTab = firstParam(sp.tab);
  const tab: ResearchTab = isResearchTab(rawTab) ? rawTab : "points";
  const selectedDate = firstParam(sp.date);
  const selectedTheme = firstParam(sp.theme);

  const db = configuredDbStatus();
  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Market Data · study_v1.0"
          title="Research from twenty years of prices"
          description="Rule-generated daily chart stories, multibagger and comeback history, and thematic baskets computed from a local 20-year archive — always with survivorship bias disclosed."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  const data = await Promise.all([
    getFreshnessMap(),
    getDataPointDays(),
    getMultibaggers(),
    getComebacks(),
    getThemes(),
  ]).then(
    (v) => ({ ok: true as const, v }),
    (err: unknown) => ({ ok: false as const, err: err instanceof Error ? err : new Error(String(err)) }),
  );
  if (!data.ok) {
    return (
      <>
        <PageHeader
          eyebrow="Market Data · study_v1.0"
          title="Research from twenty years of prices"
          description="Rule-generated daily chart stories, multibagger and comeback history, and thematic baskets computed from a local 20-year archive — always with survivorship bias disclosed."
        />
        <DbDisconnected db={{ configured: true, connected: false, error: data.err.message }} />
      </>
    );
  }
  const [freshness, dataPoints, multibaggers, comebacks, themes] = data.v;

  const f = freshness.research_studies ?? null;
  const details = (f?.details_json ?? null) as ResearchFreshnessDetails | null;
  const archive = details?.archive ?? null;
  const archiveStart = archive?.start ?? multibaggers?.summary.archive_start ?? comebacks?.summary.archive_start ?? null;
  const archiveEnd = archive?.end ?? multibaggers?.meta?.as_of_date ?? comebacks?.meta?.as_of_date ?? null;
  const totalBytes = (archive?.equity_bytes ?? 0) + (archive?.index_bytes ?? 0);
  const generatedAt = f?.last_success_at ?? multibaggers?.meta?.generated_at ?? null;
  const hasAnything =
    dataPoints.days.length > 0 || Boolean(multibaggers) || Boolean(comebacks) || themes.themes.length > 0;

  const orderedDays = [...dataPoints.days].sort((a, b) => b.date.localeCompare(a.date));
  const activeDay = orderedDays.find((d) => d.date === selectedDate) ?? orderedDays[0] ?? null;
  const selectedThemeSlug =
    (themes.themes.find((x) => x.slug === selectedTheme) ??
      themes.themes.find((x) => x.computed) ??
      themes.themes[0])?.slug ?? null;

  const tabCounts: Record<ResearchTab, string> = {
    points: `${dataPoints.days.length} session${dataPoints.days.length === 1 ? "" : "s"}`,
    multibaggers: multibaggers ? `${multibaggers.summary.episodes_5x.toLocaleString("en-IN")} episodes` : "not run",
    comebacks: comebacks ? `${comebacks.summary.comebacks.toLocaleString("en-IN")} stocks` : "not run",
    themes: `${themes.themes.length} basket${themes.themes.length === 1 ? "" : "s"}`,
  };

  return (
    <>
      <PageHeader
        eyebrow="Market Data · study_v1.0"
        title="Research from twenty years of prices"
        description={
          <>
            Deterministic studies computed by DuckDB over a local 20-year ZSTD Parquet archive, then stored as
            compact snapshots so they load from Postgres here. Data Points are rule-generated chart stories;
            Multibaggers and Comebacks are historical studies; Themes are equal-weight baskets. Every study is
            explicit that the archive holds only <strong className="font-semibold text-ink">currently active</strong>{" "}
            NSE mainboard stocks, so all counts are survivorship-biased.
          </>
        }
        right={
          <>
            <FreshnessBadge status={f?.status} />
            <span className="text-[11px] text-subtle">
              {generatedAt ? `Computed ${fmtIstStamp(generatedAt)}` : "Studies not generated yet"}
            </span>
          </>
        }
      />

      {f?.status === "Update Failed" && (
        <Callout tone="danger" className="mb-5" title="The last study run failed">
          {details?.error ?? "Run `alphadesk run-studies` on the Mac and check data/run_studies.log."} Snapshots below are
          from the previous successful run, if any.
        </Callout>
      )}

      {/* Archive strip */}
      {archive && (
        <div className="mb-5 grid grid-cols-2 gap-3 rounded-2xl border border-line bg-surface-2 px-4 py-3.5 text-[11px] leading-snug sm:grid-cols-3 xl:grid-cols-5">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">Archive window</div>
            <div className="mt-0.5 text-[12.5px] font-semibold tabular-nums text-ink">
              {archive.start && archive.end ? `${fmtDateIN(archive.start)} → ${fmtDateIN(archive.end)}` : "—"}
            </div>
            <div className="text-subtle">20-year daily history</div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">Equity prices</div>
            <div className="mt-0.5 text-[12.5px] font-semibold tabular-nums text-ink">
              {archive.equity_rows ? archive.equity_rows.toLocaleString("en-IN") : "—"} rows
            </div>
            <div className="text-subtle">Yahoo Finance split-adjusted closes</div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">Universe</div>
            <div className="mt-0.5 text-[12.5px] font-semibold tabular-nums text-ink">
              {archive.equity_symbols ? archive.equity_symbols.toLocaleString("en-IN") : "—"} active stocks
            </div>
            <div className="text-subtle">current NSE mainboard list only</div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">Local Parquet (ZSTD)</div>
            <div className="mt-0.5 text-[12.5px] font-semibold tabular-nums text-ink">
              {totalBytes > 0 ? fmtMb(totalBytes) : "—"}
            </div>
            <div className="text-subtle">never uploaded; data/parquet/ on the Mac</div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">Runner</div>
            <div className="mt-0.5 text-[12.5px] font-semibold text-ink">DuckDB {archive.duckdb_version ?? ""}</div>
            <div className="text-subtle">
              Manifest built {archive.built_at ? fmtIstStamp(archive.built_at) : "—"}
            </div>
          </div>
        </div>
      )}

      {!hasAnything && (
        <Callout tone="info" className="mb-5" icon={<Info className="h-4 w-4" />} title="How to populate this section">
          This page renders snapshots from <code className="rounded bg-surface px-1 text-[11px]">research_studies</code>. On the
          Mac run <code className="rounded bg-surface px-1 text-[11px]">.venv/bin/alphadesk backfill-history</code> once to
          build the local 20-year ZSTD Parquet archive, then{" "}
          <code className="rounded bg-surface px-1 text-[11px]">.venv/bin/alphadesk run-studies</code> to generate the Data
          Points, Multibaggers, Comebacks and Themes snapshots.
        </Callout>
      )}

      {/* Tabs */}
      <nav aria-label="Market data studies" className="mb-5 grid grid-cols-2 gap-2 lg:grid-cols-4">
        {RESEARCH_TABS.map((t) => {
          const active = t.key === tab;
          return (
            <Link
              key={t.key}
              href={`/market-data?tab=${t.key}`}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group rounded-xl border px-4 py-3 transition-colors",
                active
                  ? "border-brand/40 bg-brand-soft"
                  : "border-line bg-surface hover:border-line-strong hover:bg-surface-2",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={cn("text-[13px] font-semibold", active ? "text-ink" : "text-muted group-hover:text-ink")}>
                  {t.label}
                </span>
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums",
                    active ? "bg-surface text-brand" : "bg-surface-muted text-subtle",
                  )}
                >
                  {tabCounts[t.key]}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] leading-snug text-subtle">{t.blurb}</div>
            </Link>
          );
        })}
      </nav>

      {tab === "points" && (
        <DataPointsPanel
          sessions={dataPoints.days.map((d) => ({ date: d.date, cards: d.cards.length }))}
          active={activeDay}
          meta={dataPoints.meta}
        />
      )}

      {tab === "multibaggers" &&
        (multibaggers ? (
          <MultibaggersView
            summary={multibaggers.summary}
            rows={multibaggers.rows}
            caveats={multibaggers.meta?.caveats ?? ""}
            asOf={multibaggers.meta?.as_of_date ?? null}
          />
        ) : (
          <StudyNotReady tabLabel="Multibaggers" />
        ))}

      {tab === "comebacks" &&
        (comebacks ? (
          <ComebacksView
            summary={comebacks.summary}
            rows={comebacks.rows}
            cases={comebacks.cases}
            caveats={comebacks.meta?.caveats ?? ""}
            asOf={comebacks.meta?.as_of_date ?? null}
          />
        ) : (
          <StudyNotReady tabLabel="Comebacks" />
        ))}

      {tab === "themes" && (
        <ThemesView
          themes={themes.themes.map((t) =>
            t.slug === selectedThemeSlug
              ? t
              : { ...t, description: null, symbols: [], payload: null, holdings: [] },
          )}
          selectedSlug={selectedTheme}
          meta={themes.meta}
        />
      )}

      {/* Footnote */}
      <Panel className="mt-6 p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-4xl">
            <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
              <ShieldAlert className="h-3.5 w-3.5 text-warn" aria-hidden /> Limitations &amp; bias — always on
            </div>
            <ul className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-muted">
              <li>
                <strong className="font-medium text-ink">Survivorship bias:</strong> the equity archive is the current
                active NSE mainboard list ({archive?.equity_symbols?.toLocaleString("en-IN") ?? "—"} stocks). Delisted,
                merged and renamed companies are absent, so Multibaggers and Comebacks counts are upper bounds on what
                an investor could have earned.
              </li>
              <li>
                <strong className="font-medium text-ink">Prices, not total returns:</strong> Yahoo Close is adjusted for
                splits/bonuses; dividends, transaction costs, taxes, liquidity and impact costs are excluded. Small-cap
                and penny-stock multiples can be extreme.
              </li>
              <li>
                <strong className="font-medium text-ink">Point-in-time membership:</strong> Nifty 50 stock comparisons and
                sector labels use current membership/classification for all history. Sector labels exist only for
                index-mapped companies.
              </li>
              <li>
                <strong className="font-medium text-ink">History window:</strong>{" "}
                {archiveStart && archiveEnd ? `${fmtDateIN(archiveStart)} → ${fmtDateIN(archiveEnd)}` : "the last 20 years"}.
                Prices before the archive start are not observed; a running peak on day one may be older.
              </li>
              <li>
                <strong className="font-medium text-ink">No predictions:</strong> every study is a description of the past,
                computed deterministically (study_v1.0). None of it is investment advice or a recommendation.
              </li>
            </ul>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Badge tone="brand">Calculated</Badge>
            <Badge tone="info">Sourced indices</Badge>
            <Link
              href="/methodology"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:text-brand-strong"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden /> Methodology
            </Link>
          </div>
        </div>
      </Panel>
    </>
  );
}
