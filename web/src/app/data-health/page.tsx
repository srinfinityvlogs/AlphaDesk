import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  DatabaseBackup,
  Star,
} from "lucide-react";
import { getDataHealthPayload } from "@/lib/queries";
import { getReportArchive } from "@/lib/reports-server";
import { fmtReportDate, reportStatusMeta } from "@/lib/reports";
import { cn, fmtDateIN, fmtDateTimeIST, fmtIstStamp, fmtNum, fmtPct } from "@/lib/format";
import { runStatusMeta, type BadgeTone } from "@/lib/ui";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { StatTile } from "@/components/ui/StatTile";
import { Callout, DbDisconnected, EmptyState } from "@/components/ui/StateViews";

export const dynamic = "force-dynamic";

export const metadata = { title: "Data Health" };

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

function detailList(details: Record<string, unknown> | null, key: string): string {
  const v = details?.[key];
  if (Array.isArray(v)) return v.map((x) => String(x)).join(", ") || "—";
  return "—";
}

function detailString(details: Record<string, unknown> | null, key: string): string | null {
  const v = details?.[key];
  return v === null || v === undefined ? null : String(v);
}

function fmtDuration(ms: number | null): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

/* --------------------------------------------------------------------------------------- */
/* Phase 7 · ops_v1.0 digest & backup state (stored in dataset_freshness details_json)      */
/* --------------------------------------------------------------------------------------- */

interface OpsIssue {
  code?: string;
  severity?: string;
  title?: string;
  detail?: string;
}

interface OpsHealthDetails {
  formula_version?: string;
  severity?: string;
  status_label?: string;
  checked_at?: string | null;
  issue_count?: number;
  issues?: OpsIssue[];
  telegram_configured?: boolean;
  last_alert_at?: string | null;
  last_alert_status?: string | null;
  last_alert_error?: string | null;
  metrics?: Record<string, unknown>;
  note?: string;
}

interface OpsBackupDetails {
  formula_version?: string;
  format?: string;
  latest_backup_at?: string | null;
  file?: string | null;
  size_mb?: number | null;
  total_rows?: number | null;
  table_count?: number | null;
  sha256?: string | null;
  restore_command?: string | null;
  kept_archives?: string[];
  retention_keep?: number | null;
  remote_sync?: boolean;
  note?: string | null;
  row_counts?: Record<string, number>;
}

function opsSeverityMeta(severity: string | undefined | null): { label: string; tone: BadgeTone } {
  switch ((severity ?? "").toUpperCase()) {
    case "OK":
      return { label: "OK", tone: "pos" };
    case "WARNING":
      return { label: "Warning", tone: "warn" };
    case "CRITICAL":
      return { label: "Critical", tone: "neg" };
    default:
      return { label: "Not evaluated", tone: "neutral" };
  }
}

function asRecord<T>(value: unknown): T | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as T) : null;
}

interface AnomalyTableRow {
  action_id: number;
  symbol: string;
  company_name: string;
  ex_date: string;
  action_type: string;
  observed_jump_pct: number | null;
  notes: string | null;
}

function AnomalyTable({ rows, compact = false }: { rows: AnomalyTableRow[]; compact?: boolean }) {
  return (
    <table className="w-full border-collapse">
      <thead className="sticky top-0 z-10 bg-surface">
        <tr className="border-b border-line">
          <th className={TH}>Ex-date</th>
          <th className={TH}>Symbol</th>
          {!compact && <th className={TH}>Flag</th>}
          <th className={cn(TH, "text-right")}>Observed 1D jump</th>
          <th className={TH}>Notes</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.action_id} className="border-b border-line/70 last:border-0">
            <td className={TD}>{fmtDateIN(a.ex_date)}</td>
            <td className="whitespace-nowrap px-3 py-2">
              <div className="text-[12px] font-semibold tabular-nums text-ink">{a.symbol}</div>
              <div className="max-w-[180px] truncate text-[10px] text-subtle" title={a.company_name}>
                {a.company_name}
              </div>
            </td>
            {!compact && (
              <td className="px-3 py-2">
                <Badge tone="warn">
                  {a.action_type === "ANOMALY_REVIEW" ? "Unverified jump" : a.action_type}
                </Badge>
              </td>
            )}
            <td
              className={cn(
                TD,
                "text-right font-semibold",
                (a.observed_jump_pct ?? 0) < 0 ? "text-neg" : "text-pos",
              )}
            >
              {a.observed_jump_pct !== null ? fmtPct(a.observed_jump_pct, 1) : "—"}
            </td>
            <td className="min-w-[240px] whitespace-normal px-3 py-2 text-[11px] leading-snug text-muted">
              {a.notes ?? "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function DataHealthPage() {
  const [payload, reportArchive] = await Promise.all([
    getDataHealthPayload(),
    getReportArchive().catch(() => null),
  ]);
  const { db, freshness, runs, anomalies, anomalyCounts, stats, exceptions } = payload;

  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Operations"
          title="Data Health"
          description="Freshness per dataset, ingestion runs, unverified price anomalies and database size against the free 1 GB Neon ceiling."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  const currentCount = freshness.filter((f) => f.status.toLowerCase() === "current").length;
  const otherStatusCount = freshness.length - currentCount;
  const failedRuns = runs.filter((r) => r.status === "FAILED" || r.status === "PARTIAL").length;
  const isMainboard = (a: (typeof anomalies)[number]) =>
    a.is_active && !a.is_etf_or_reit && ["EQ", "BE", "BZ"].includes(a.series);
  const activeAnomalies = anomalies.filter(isMainboard);
  const inactiveAnomalies = anomalies.filter((a) => !isMainboard(a));
  const sizeMb = stats?.db_size_mb ?? null;
  const limitMb = stats?.neon_free_limit_mb ?? 1024;
  const sizePct = sizeMb !== null ? (sizeMb / limitMb) * 100 : 0;

  // Phase 7 · ops_v1.0 digest (alert-health) and local backup metadata
  const opsHealthRow = freshness.find((f) => f.dataset_key === "ops_health") ?? null;
  const opsBackupRow = freshness.find((f) => f.dataset_key === "ops_backups") ?? null;
  const opsDetails = asRecord<OpsHealthDetails>(opsHealthRow?.details_json);
  const backupDetails = asRecord<OpsBackupDetails>(opsBackupRow?.details_json);
  const opsMeta = opsSeverityMeta(opsDetails?.severity);
  const opsIssues = Array.isArray(opsDetails?.issues) ? opsDetails!.issues! : [];
  const telegramConfigured = opsDetails?.telegram_configured === true;
  const opsBackupStatus = opsBackupRow?.status ?? "Unavailable";
  const watchlistCount = stats?.watchlists ?? null;
  const journalCount = stats?.journal_entries ?? null;
  const presetsCount = stats?.screener_presets ?? null;
  const intradayCount = stats?.intraday_breadth_snapshots ?? null;
  const opsMetrics = asRecord<Record<string, unknown>>(opsDetails?.metrics);
  const backupAgeDays =
    typeof opsMetrics?.backup_age_days === "number" ? opsMetrics.backup_age_days : null;
  const latestEod = typeof opsMetrics?.latest_eod_session === "string" ? opsMetrics.latest_eod_session : null;
  const expectedSession =
    typeof opsMetrics?.expected_session === "string" ? opsMetrics.expected_session : null;
  const opsIssueCount = opsDetails ? (opsDetails.issue_count ?? opsIssues.length) : 0;
  const backupTone: "pos" | "warn" | "neg" | "neutral" =
    opsBackupStatus.toLowerCase() === "current"
      ? "pos"
      : opsBackupStatus.toLowerCase() === "delayed"
        ? "warn"
        : opsBackupStatus.toLowerCase() === "update failed"
          ? "neg"
          : "neutral";

  return (
    <>
      <PageHeader
        eyebrow="Operations"
        title="Data Health"
        description="An honest view of the pipeline: what updated, what is stale, which price jumps are unverified, and how much of the free Postgres footprint is used. A dashboard number is only as good as the freshness label attached to it."
        right={
          <>
            <FreshnessBadge status={freshness.find((f) => f.dataset_key === "daily_prices")?.status} />
            <span className="text-[11px] text-subtle">
              {exceptions.length === 0
                ? "No exception runs"
                : `${exceptions.length} run${exceptions.length === 1 ? "" : "s"} with exceptions`}
            </span>
          </>
        }
      />

      {/* Summary strip */}
      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Datasets"
          value={`${currentCount} / ${freshness.length} current`}
          tone={currentCount === freshness.length ? "pos" : "warn"}
          sub={
            otherStatusCount === 0
              ? "Every tracked dataset is current for the latest session."
              : `${otherStatusCount} dataset${otherStatusCount === 1 ? "" : "s"} with another freshness status (see matrix).`
          }
        />
        <StatTile
          label="Unverified anomalies"
          value={fmtNum(anomalyCounts.total, 0)}
          tone={anomalyCounts.total > 0 ? "warn" : "pos"}
          sub={`${fmtNum(anomalyCounts.active, 0)} on active mainboard scrips · ${fmtNum(anomalyCounts.inactive, 0)} on inactive / rights-entitlement symbols.`}
        />
        <StatTile
          label="Failed / partial runs (last 50)"
          value={fmtNum(failedRuns, 0)}
          tone={failedRuns > 0 ? "neg" : "pos"}
          sub={`${runs.length} most recent ingestion runs listed below.`}
        />
        <StatTile
          label="Database size"
          value={sizeMb !== null ? `${fmtNum(sizeMb, 1)} MB` : "—"}
          tone={sizePct > 85 ? "neg" : sizePct > 70 ? "warn" : "brand"}
          sub={
            sizeMb !== null
              ? `${fmtNum(sizePct, 1)}% of the ${fmtNum(limitMb, 0)} MB free Neon tier ceiling (local Postgres measures its own storage).`
              : "Size query unavailable."
          }
        />
      </div>

      {/* Dataset matrix */}
      <Panel className="mb-5">
        <PanelHeader
          eyebrow="Freshness"
          title="Dataset matrix"
          subtitle="Status definitions: Current, Latest Available, Delayed, Pending Update, Historical, Update Failed, Unavailable. Hover any badge for what it means."
          right={
            <Link
              href="/data-sources"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
            >
              Sources <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          }
        />
        <div className="thin-scroll overflow-x-auto px-5 py-2">
          {freshness.length === 0 ? (
            <EmptyState title="No datasets yet" message="Run the engine setup and ingestion first." />
          ) : (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Dataset</th>
                  <th className={TH}>Status</th>
                  <th className={TH}>Latest data</th>
                  <th className={TH}>Last success (IST)</th>
                  <th className={TH}>Cadence</th>
                  <th className={cn(TH, "text-right")}>Rows</th>
                  <th className={cn(TH, "text-right")}>Warnings</th>
                  <th className={TH}>Notes</th>
                </tr>
              </thead>
              <tbody>
                {freshness.map((f) => (
                  <tr key={f.dataset_key} className="border-b border-line/70 last:border-0">
                    <td className="px-3 py-2.5">
                      <div className="text-[12.5px] font-medium text-ink">{f.display_name}</div>
                      <div className="font-mono text-[10px] text-subtle">{f.dataset_key}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <FreshnessBadge status={f.status} />
                    </td>
                    <td className={TD}>{f.latest_data_date ? fmtDateIN(f.latest_data_date) : "—"}</td>
                    <td className={cn(TD, "text-[11px]")}>
                      {f.last_success_at ? fmtIstStamp(f.last_success_at) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-[11.5px] text-muted">{f.expected_cadence}</td>
                    <td className={cn(TD, "text-right")}>{fmtNum(f.row_count, 0)}</td>
                    <td
                      className={cn(
                        TD,
                        "text-right",
                        f.warning_count > 0 ? "font-semibold text-warn" : "text-subtle",
                      )}
                    >
                      {fmtNum(f.warning_count, 0)}
                    </td>
                    <td className="max-w-[260px] px-3 py-2.5 text-[11px] leading-snug text-muted">
                      {f.dataset_key === "sector_metrics"
                        ? `${f.warning_count > 0 ? `${f.warning_count} thin sector sample${f.warning_count === 1 ? "" : "s"} (under 5 mapped members): ${detailList(f.details_json, "thin_sectors")} · ` : "Equal-weight stock sectors + open RRG approximation · "}${detailString(f.details_json, "mapped_active_stocks") ?? "—"} mapped active stocks · ${detailString(f.details_json, "index_rrg_rows") ?? "—"} index RRG rows.`
                        : f.dataset_key === "institutional_flows"
                          ? `${detailString(f.details_json, "note") ?? "NSE free endpoint serves the latest session only."} Expected session ${detailString(f.details_json, "expected_session") ?? "—"} · primary series ${detailString(f.details_json, "primary_segment") ?? "CASH_PROVISIONAL"} · Upstox history ${detailString(f.details_json, "upstox_configured") === "true" ? "configured (stored separately as NSE_CASH)" : "not configured"} · formula ${detailString(f.details_json, "formula_version") ?? "flow_v1.0"}.`
                        : f.dataset_key === "research_studies"
                          ? `Local 20Y Parquet archive ${detailString(f.details_json, "archive") ?? ""}`.trim() + ` · study_v1.0 snapshots in research_studies (Multibaggers, Comebacks, Data Points, Themes) · survivorship bias always applies — see Market Data.`
                        : f.dataset_key === "fpi_sector_flows"
                          ? `${detailString(f.details_json, "periods") ?? "—"} fortnight(s) (${detailString(f.details_json, "first_period_end") ?? "—"} → ${detailString(f.details_json, "latest_period_end") ?? "—"}) · ${detailString(f.details_json, "sectors_this_period") ?? "—"} of 23 sectors in the latest period · ${detailString(f.details_json, "taxonomy") ?? "23-sector NSDL taxonomy"} · formula ${detailString(f.details_json, "formula_version") ?? "flow_v1.0"}.`
                        : f.dataset_key === "financial_results"
                          ? `Partial coverage · ${detailString(f.details_json, "latest_quarter") ?? "—"} has ${detailString(f.details_json, "latest_quarter_stocks") ?? "0"} of ${detailString(f.details_json, "universe_active") ?? "—"} stocks (${detailString(f.details_json, "latest_quarter_coverage_pct") ?? "0"}%) · ${detailString(f.details_json, "stocks_covered") ?? "0"} stocks across stored quarters · ${detailList(f.details_json, "sources")}.`
                          : f.dataset_key === "sector_fundamentals"
                            ? `${detailString(f.details_json, "quarters") ?? "—"} quarter(s) · ${detailString(f.details_json, "sectors") ?? "—"} sectors · ${detailString(f.details_json, "sectors_ranked") ?? "0"} ranked (≥${detailString(f.details_json, "min_reported_for_rank") ?? "2"} results) · formula ${detailString(f.details_json, "formula_version") ?? "fund_v1.0"}.`
                            : f.dataset_key === "corporate_events"
                              ? `${detailString(f.details_json, "upcoming_earnings") ?? "0"} upcoming expected earnings date(s) · next ${detailString(f.details_json, "next_earnings_date") ?? "—"} · ${detailString(f.details_json, "note") ?? "third-party estimates"}.`
                              : f.dataset_key === "ops_health"
                                ? `${detailString(f.details_json, "status_label") ?? "—"} at ${detailString(f.details_json, "checked_at") ? fmtDateTimeIST(detailString(f.details_json, "checked_at")) : "—"} · ${detailString(f.details_json, "issue_count") ?? "0"} open issue(s) · Telegram ${detailString(f.details_json, "telegram_configured") === "true" ? "configured" : "not configured"} · ops_v1.0 digest.`
                                : f.dataset_key === "ops_backups"
                                  ? `Local archive ${detailString(f.details_json, "file") ?? "—"} · ${detailString(f.details_json, "size_mb") ?? "—"} MB · ${detailString(f.details_json, "table_count") ?? "—"} tables · ${fmtNum(Number(detailString(f.details_json, "total_rows") ?? "NaN"), 0)} rows · latest ${detailString(f.details_json, "latest_backup_at") ? fmtDateTimeIST(detailString(f.details_json, "latest_backup_at")) : "—"}.`
                                  : f.warning_count > 0
                          ? `${f.warning_count} unverified price-jump anomalies (see below).`
                          : f.dataset_key === "index_history"
                            ? "OHLC only; no P/E, P/B or yield."
                            : f.dataset_key === "index_daily"
                              ? "Snapshot adds P/E, P/B and dividend yield."
                              : f.dataset_key === "corporate_actions"
                                ? "Verified splits and bonuses applied to adjusted closes."
                                : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Panel>

      {/* Fundamentals coverage (Phase 3) */}
      {(() => {
        const fr = freshness.find((f) => f.dataset_key === "financial_results");
        const sf = freshness.find((f) => f.dataset_key === "sector_fundamentals");
        const ce = freshness.find((f) => f.dataset_key === "corporate_events");
        const frD = (fr?.details_json ?? null) as Record<string, unknown> | null;
        const sfD = (sf?.details_json ?? null) as Record<string, unknown> | null;
        const ceD = (ce?.details_json ?? null) as Record<string, unknown> | null;
        const coverPct = Number(frD?.latest_quarter_coverage_pct ?? 0);
        const awaiting = Array.isArray(sfD?.sectors_awaiting_results)
          ? (sfD!.sectors_awaiting_results as unknown[]).map(String)
          : [];
        const rawSources = frD?.sources;
        const sources = Array.isArray(rawSources)
          ? rawSources.map(String)
          : rawSources && typeof rawSources === "object"
            ? Object.keys(rawSources as Record<string, unknown>)
            : [];
        const hasRows = Number(stats?.financial_results ?? 0) > 0;
        return (
          <Panel className="mb-5">
            <PanelHeader
              eyebrow="Fundamentals · fund_v1.0"
              title="Quarterly results coverage"
              subtitle="There is no free official bulk source for Indian quarterly fundamentals. These numbers state exactly how much is stored, from which sources, and what is still missing — the Earnings and Revenue & Profit pages label the same caveat."
              right={
                <div className="flex flex-wrap items-center gap-1.5">
                  <FreshnessBadge status={fr?.status} />
                  <FreshnessBadge status={sf?.status} />
                  <FreshnessBadge status={ce?.status} />
                </div>
              }
            />
            {!hasRows ? (
              <div className="px-5 py-6 text-xs leading-relaxed text-muted">
                <p className="font-medium text-ink">No quarterly results stored yet.</p>
                <p className="mt-1">
                  Import the Yahoo Finance fallback or upload your own CSV / Excel to populate{" "}
                  <code className="rounded bg-surface-muted px-1 text-[11px]">financial_results</code>:
                </p>
                <pre className="mt-2 w-fit max-w-full overflow-x-auto rounded-lg bg-surface-muted px-3 py-2 text-[11px] leading-relaxed text-ink">
{`cd engine
.venv/bin/alphadesk import-results-yahoo --min-at20 5 --limit 600
.venv/bin/alphadesk import-results ../data/templates/financial_results_template.csv
.venv/bin/alphadesk recompute-fundamentals`}
                </pre>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 px-5 py-4 lg:grid-cols-3">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                    Results coverage
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-2 text-[12px]">
                    <span className="text-muted">
                      {detailString(frD, "latest_quarter") ?? "Latest quarter"}
                    </span>
                    <span className="font-semibold tabular-nums text-ink">
                      {detailString(frD, "latest_quarter_stocks") ?? "0"} of{" "}
                      {fmtNum(Number(frD?.universe_active ?? 0), 0)} stocks
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                    <div className="h-full rounded-full bg-brand" style={{ width: `${Math.min(100, Math.max(0, coverPct))}%` }} />
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-muted">
                    {fmtNum(coverPct, 2)}% of the active mainboard universe has this quarter.{" "}
                    {detailString(frD, "stocks_covered") ?? "0"} distinct stocks are covered across the
                    stored quarters · {fmtNum(stats?.financial_results ?? 0, 0)} result rows in{" "}
                    <code className="rounded bg-surface-muted px-1">financial_results</code>.
                    {sources.length > 0 ? ` Sources: ${sources.join(", ")}.` : ""}
                  </p>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                    Sector aggregates
                  </div>
                  <p className="mt-2 text-[12px] leading-relaxed text-muted">
                    <span className="font-semibold text-ink">{detailString(sfD, "quarters") ?? "0"}</span> quarter(s) ×{" "}
                    <span className="font-semibold text-ink">{detailString(sfD, "sectors") ?? "0"}</span> sectors stored in{" "}
                    <code className="rounded bg-surface-muted px-1 text-[11px]">sector_fundamentals_quarterly</code> (
                    {fmtNum(stats?.sector_fundamentals_quarterly ?? 0, 0)} rows).{" "}
                    <span className="font-semibold text-ink">{detailString(sfD, "sectors_ranked") ?? "0"}</span>{" "}
                    sector(s) currently meet the ≥{detailString(sfD, "min_reported_for_rank") ?? "2"} reported-results
                    threshold for a blended rank. Ranks and medians update as more results arrive; sectors
                    without results show “0 of N results in” instead of an estimate.
                  </p>
                  {awaiting.length > 0 && (
                    <p className="mt-2 text-[11px] leading-relaxed text-subtle">
                      Awaiting any stored result ({awaiting.length}): {awaiting.join(", ")}.
                    </p>
                  )}
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                    Expected earnings calendar
                  </div>
                  <p className="mt-2 text-[12px] leading-relaxed text-muted">
                    <span className="font-semibold text-ink">{detailString(ceD, "upcoming_earnings") ?? "0"}</span>{" "}
                    upcoming expected earnings date(s) in{" "}
                    <code className="rounded bg-surface-muted px-1 text-[11px]">corporate_events</code>
                    {detailString(ceD, "next_earnings_date")
                      ? ` · next on ${fmtDateIN(detailString(ceD, "next_earnings_date"))}`
                      : ""}
                    . Upcoming dates are third-party estimates from the Yahoo Finance calendar and can be
                    moved by companies; they are refreshed per stock on every Yahoo results import.
                  </p>
                  <p className="mt-2 text-[11px] leading-relaxed text-subtle">
                    Filing timestamps (<code className="rounded bg-surface-muted px-1">filed_at</code>) exist
                    only for manual uploads that supply them, so post-result price moves stay “—” until then.
                  </p>
                </div>
              </div>
            )}
          </Panel>
        );
      })()}

      {/* Institutional flows coverage (Phase 4) */}
      {(() => {
        const fc = freshness.find((f) => f.dataset_key === "institutional_flows");
        const ff = freshness.find((f) => f.dataset_key === "fpi_sector_flows");
        const fcD = (fc?.details_json ?? null) as Record<string, unknown> | null;
        const ffD = (ff?.details_json ?? null) as Record<string, unknown> | null;
        const bt = (ffD?.backtest ?? null) as Record<string, unknown> | null;
        const btRows = Array.isArray(bt?.rows) ? (bt!.rows as Array<Record<string, unknown>>) : [];
        const btObs = btRows.reduce((a, r) => a + Number(r.observations ?? 0), 0);
        const mapped = Array.isArray(bt?.mapped_sectors) ? bt!.mapped_sectors.length : 0;
        const segmentsRaw = fcD?.segments;
        const segmentKeys =
          segmentsRaw && typeof segmentsRaw === "object" ? Object.keys(segmentsRaw as Record<string, unknown>) : [];
        return (
          <Panel className="mb-5">
            <PanelHeader
              eyebrow="Institutional flows · flow_v1.0"
              title="FII / DII cash & NSDL FPI coverage"
              subtitle="Two separate datasets: daily exchange-reported cash flows from NSE and fortnightly custodian-settled FPI sector flows from NSDL. They are never added together."
              right={
                <div className="flex flex-wrap items-center gap-1.5">
                  <FreshnessBadge status={fc?.status} />
                  <FreshnessBadge status={ff?.status} />
                  <Link
                    href="/flows"
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
                  >
                    Open Flows <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </div>
              }
            />
            <div className="grid grid-cols-1 gap-4 px-5 py-4 lg:grid-cols-3">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  NSE FII / DII daily cash
                </div>
                <p className="mt-2 text-[12px] leading-relaxed text-muted">
                  <span className="font-semibold text-ink">{fmtNum(stats?.institutional_flows_daily ?? 0, 0)}</span>{" "}
                  rows in{" "}
                  <code className="rounded bg-surface-muted px-1 text-[11px]">institutional_flows_daily</code>{" "}
                  across {segmentKeys.length || "no"} segment(s)
                  {segmentKeys.length > 0 ? ` (${segmentKeys.join(", ")})` : ""}. Latest stored session{" "}
                  <span className="font-semibold text-ink">
                    {fc?.latest_data_date ? fmtDateIN(fc.latest_data_date) : "—"}
                  </span>
                  {detailString(fcD, "expected_session")
                    ? ` · expected ${fmtDateIN(detailString(fcD, "expected_session"))}`
                    : ""}
                  . NSE&apos;s free endpoint serves the latest session only, so history accumulates
                  one sync at a time; optional Upstox NSE-cash history is{" "}
                  {detailString(fcD, "upstox_configured") === "true"
                    ? "configured as a separate NSE_CASH series."
                    : "not configured."}
                </p>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  NSDL FPI by sector
                </div>
                <p className="mt-2 text-[12px] leading-relaxed text-muted">
                  <span className="font-semibold text-ink">{detailString(ffD, "periods") ?? "0"}</span>{" "}
                  fortnight(s) ({detailString(ffD, "first_period_end") ?? "—"} →{" "}
                  {detailString(ffD, "latest_period_end") ?? "—"}) ·{" "}
                  <span className="font-semibold text-ink">{fmtNum(stats?.fpi_sector_flows ?? 0, 0)}</span>{" "}
                  rows in{" "}
                  <code className="rounded bg-surface-muted px-1 text-[11px]">fpi_sector_flows</code> (23
                  sectors + Others + Grand Total per fortnight). Latest period carries{" "}
                  {detailString(ffD, "sectors_this_period") ?? "0"} of 23 sectors. History starts with
                  the 30 Apr 2022 fortnight under the current 23-sector taxonomy; older legacy
                  taxonomies are excluded.
                </p>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Flow derived metrics &amp; backtest
                </div>
                <p className="mt-2 text-[12px] leading-relaxed text-muted">
                  <span className="font-semibold text-ink">{fmtNum(stats?.fpi_sector_backtest ?? 0, 0)}</span>{" "}
                  backtest row(s) in{" "}
                  <code className="rounded bg-surface-muted px-1 text-[11px]">fpi_sector_backtest</code>{" "}
                  · <span className="font-semibold text-ink">{fmtNum(btObs, 0)}</span> signal
                  observations · {mapped} mapped sectors with a Nifty sectoral index proxy. Signals
                  fire at ±₹{fmtNum(Number(bt?.threshold_cr ?? 1000), 0)} Cr net equity per
                  fortnight; unmapped sectors are excluded rather than proxied. 12-fortnight trailing
                  sums need a complete window and are left blank until then.
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-subtle">
                  Derived rows and backtest inputs are cheap to rebuild from stored data with{" "}
                  <code className="rounded bg-surface-muted px-1">alphadesk recompute-flows</code>.
                </p>
              </div>
            </div>
          </Panel>
        );
      })()}

      {/* Automated reports coverage (Phase 5) */}
      {(() => {
        const rf = freshness.find((f) => f.dataset_key === "reports");
        const rd = (rf?.details_json ?? null) as Record<string, unknown> | null;
        const latestId = rd?.latest_report_id as number | undefined;
        const latestType = (rd?.latest_report_type as string | undefined) ?? null;
        const latestDate = (rd?.latest_report_date as string | undefined) ?? null;
        const editionLabel = (rd?.edition_status_label as string | undefined) ?? null;
        const revision = Number(rd?.revision ?? 0);
        const pendingN = Number(rd?.pending_inputs ?? 0);
        const unavailableN = Number(rd?.unavailable_inputs ?? 0);
        const requiredMissing = Number(rd?.required_for_final_missing ?? 0);
        const liveReports = Number(rd?.live_reports ?? 0);
        const missingList = Array.isArray(rd?.missing_inputs)
          ? (rd!.missing_inputs as Array<Record<string, unknown>>)
          : [];
        const counts = reportArchive?.counts;
        return (
          <Panel className="mb-5">
            <PanelHeader
              eyebrow="Automated reports · report_v1.0"
              title="Report editions & missing inputs"
              subtitle="Every edition is an immutable snapshot built deterministically from stored data. Freshness for the reports dataset is Current only when no input is Pending Update and nothing required for the final report is missing."
              right={
                <div className="flex flex-wrap items-center gap-1.5">
                  <FreshnessBadge status={rf?.status} />
                  <Link
                    href="/reports"
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
                  >
                    Open Reports <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </div>
              }
            />
            <div className="grid grid-cols-1 gap-4 px-5 py-4 lg:grid-cols-3">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Latest edition
                </div>
                {latestId ? (
                  <>
                    <p className="mt-2 text-[12px] leading-relaxed text-muted">
                      <Link
                        href={`/reports/${latestId}`}
                        className="font-semibold text-ink underline decoration-line underline-offset-2 hover:text-brand"
                      >
                        {editionLabel ?? latestType ?? "Edition"}
                      </Link>{" "}
                      for{" "}
                      <span className="font-medium text-ink">
                        {latestDate ? fmtReportDate(latestDate) : "—"}
                      </span>
                      , revision {revision || 1}. Status label:{" "}
                      <span className="font-medium text-ink">
                        {reportStatusMeta((rd?.edition_status as string | undefined) ?? undefined).label}
                      </span>
                      .
                    </p>
                    <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-subtle">
                      <Badge tone={pendingN > 0 ? "warn" : "neutral"}>{pendingN} pending</Badge>
                      <Badge tone="neutral">{unavailableN} unavailable</Badge>
                      <Badge tone={requiredMissing > 0 ? "neg" : "pos"}>
                        {requiredMissing} required for final missing
                      </Badge>
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-[12px] leading-relaxed text-muted">
                    No report edition has been generated yet. Run{" "}
                    <code className="rounded bg-surface-muted px-1 text-[11px]">alphadesk generate-report</code>{" "}
                    or the scheduled GitHub Action.
                  </p>
                )}
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Archive (latest revisions)
                </div>
                <p className="mt-2 text-[12px] leading-relaxed text-muted">
                  <span className="font-semibold text-ink">{fmtNum(counts?.ALL ?? 0, 0)}</span>{" "}
                  latest edition(s) stored across the three slots —{" "}
                  <span className="font-medium text-ink">{fmtNum(counts?.MORNING ?? 0, 0)}</span>{" "}
                  pre-market,{" "}
                  <span className="font-medium text-ink">{fmtNum(counts?.PRELIM ?? 0, 0)}</span>{" "}
                  preliminary and{" "}
                  <span className="font-medium text-ink">{fmtNum(counts?.FINAL ?? 0, 0)}</span>{" "}
                  final. Older revisions remain readable from each reader page.
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-subtle">
                  Latest row holds {fmtNum(liveReports, 0)} live edition(s) at generation time. Slot
                  schedule: 08:30, 16:15 and 20:00 IST on NSE trading days only.
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-subtle">
                  Data sources: Yahoo Finance global snapshot, public RSS feeds (headlines are
                  external link-outs only) and the AlphaDesk report engine.
                </p>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Inputs not included in the latest edition
                </div>
                {missingList.length === 0 ? (
                  <p className="mt-2 text-[12px] leading-relaxed text-muted">
                    Nothing missing was recorded for the latest edition.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-1.5">
                    {missingList.map((m, i) => (
                      <li key={`${m.key ?? i}`} className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                        <span className="font-medium text-ink">{String(m.label ?? m.key ?? "Input")}</span>
                        <FreshnessBadge status={String(m.status ?? "Unavailable")} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </Panel>
        );
      })()}

      {/* Phase 6: research studies */}
      {(() => {
        const rs = freshness.find((f) => f.dataset_key === "research_studies");
        const rd = (rs?.details_json ?? null) as {
          archive?: {
            start?: string;
            end?: string;
            equity_symbols?: number;
            equity_rows?: number;
            index_rows?: number;
            equity_bytes?: number | null;
            index_bytes?: number | null;
            built_at?: string | null;
            duckdb_version?: string;
          };
          counts?: Record<string, number>;
          data_point_dates?: string[];
          theme_count?: number;
          generated_at?: string | null;
          note?: string;
          error?: string;
        } | null;
        const arc = rd?.archive ?? null;
        const counts = rd?.counts ?? {};
        const dpDates = rd?.data_point_dates ?? [];
        const totalBytes = (arc?.equity_bytes ?? 0) + (arc?.index_bytes ?? 0);
        const customCount = (rd?.theme_count ?? 0) - 6;
        return (
          <Panel className="mb-5">
            <PanelHeader
              eyebrow="Market-data studies · study_v1.0"
              title="20-year local Parquet archive & DuckDB study runner"
              subtitle="Multibaggers, Comebacks, Data Points and Thematic baskets are computed on the Mac from a local 20-year ZSTD Parquet archive (never uploaded) and stored as snapshots in research_studies. Freshness is Current when the archive end is within 10 days; it is Historical otherwise. Survivorship bias always applies (warning_count is always at least 1)."
              right={
                <div className="flex flex-wrap items-center gap-1.5">
                  <FreshnessBadge status={rs?.status} />
                  <Link
                    href="/market-data"
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
                  >
                    Open Market Data <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </div>
              }
            />
            {rs?.status === "Update Failed" && (
              <div className="border-b border-line px-5 py-3 text-[12px] leading-relaxed text-neg">
                Last study run failed: {rd?.error ?? "see data/run_studies.log on the Mac."}
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 px-5 py-4 lg:grid-cols-3">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Archive
                </div>
                {arc && arc.start && arc.end ? (
                  <>
                    <p className="mt-2 text-[12px] leading-relaxed text-muted">
                      <span className="font-semibold text-ink">
                        {fmtDateIN(arc.start)} → {fmtDateIN(arc.end)}
                      </span>
                      <br />
                      {arc.equity_symbols?.toLocaleString("en-IN") ?? "—"} active mainboard stocks ·{" "}
                      {arc.equity_rows?.toLocaleString("en-IN") ?? "—"} equity rows ·{" "}
                      {arc.index_rows?.toLocaleString("en-IN") ?? "—"} index rows
                    </p>
                    <p className="mt-2 flex flex-wrap gap-1.5">
                      <Badge tone="neutral">ZSTD Parquet {totalBytes > 0 ? `${fmtNum(totalBytes / 1048576, 1)} MB` : ""}</Badge>
                      <Badge tone="neutral">DuckDB {arc.duckdb_version ?? "—"}</Badge>
                      <Badge tone="warn">Survivorship-biased</Badge>
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-[12px] leading-relaxed text-muted">
                    Archive not built yet. Run{" "}
                    <code className="rounded bg-surface-muted px-1 text-[11px]">alphadesk backfill-history</code>{" "}
                    on the Mac.
                  </p>
                )}
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Stored snapshots
                </div>
                <ul className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-muted">
                  <li>
                    <span className="font-medium text-ink">Multibaggers:</span>{" "}
                    {counts.MULTIBAGGER ? "1 snapshot (5×/10× episodes, traits, sectors)" : "not generated"}
                  </li>
                  <li>
                    <span className="font-medium text-ink">Comebacks:</span>{" "}
                    {counts.COMEBACK ? "1 snapshot (≥90% fall → ≥5× rise, Stage 2 reclaim)" : "not generated"}
                  </li>
                  <li>
                    <span className="font-medium text-ink">Data Points:</span>{" "}
                    {counts.DATA_POINTS ?? 0} session{counts.DATA_POINTS === 1 ? "" : "s"}
                    {dpDates.length > 0 && ` (${fmtDateIN(dpDates[0])} → ${fmtDateIN(dpDates[dpDates.length - 1])})`}
                  </li>
                  <li>
                    <span className="font-medium text-ink">Themes:</span>{" "}
                    {rd?.theme_count ?? counts.THEME_BASKET ?? 0} basket{(rd?.theme_count ?? counts.THEME_BASKET ?? 0) === 1 ? "" : "s"} total,{" "}
                    {counts.THEME_BASKET ?? 0} computed, {customCount > 0 ? `${customCount} custom awaiting compute` : "6 presets"}
                  </li>
                </ul>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Last run
                </div>
                <p className="mt-2 text-[12px] leading-relaxed text-muted">
                  {rd?.generated_at ? (
                    <>
                      Computed <span className="font-medium text-ink">{fmtIstStamp(String(rd.generated_at))}</span>
                    </>
                  ) : rs?.last_success_at ? (
                    <>
                      Last success <span className="font-medium text-ink">{fmtIstStamp(rs.last_success_at)}</span>
                    </>
                  ) : (
                    "No completed run yet."
                  )}
                  <br />
                  {arc?.built_at ? `Archive built ${fmtIstStamp(arc.built_at)}` : ""}
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-subtle">
                  Recompute after refreshing the archive:{" "}
                  <code className="rounded bg-surface-muted px-1 text-[10.5px]">.venv/bin/alphadesk run-studies</code>
                </p>
              </div>
            </div>
          </Panel>
        );
      })()}

      {/* DB size bar */}
      <Panel className="mb-5 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
            Hot database size vs Neon free ceiling
          </div>
          <span className="text-[11.5px] tabular-nums text-muted">
            {sizeMb !== null ? (
              <>
                <span className="font-semibold text-ink">{fmtNum(sizeMb, 1)} MB</span> /{" "}
                {fmtNum(limitMb, 0)} MB ({fmtNum(sizePct, 1)}%)
              </>
            ) : (
              "—"
            )}
          </span>
        </div>
        <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <div
            className={cn(
              "h-full rounded-full",
              sizePct > 85 ? "bg-neg" : sizePct > 70 ? "bg-warn" : "bg-brand",
            )}
            style={{ width: `${Math.min(100, sizePct)}%` }}
          />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted">
          The engine keeps all daily prices for the 18-month window, only the trailing 130 sessions
          of stock-level indicators (hot table) and all breadth sessions, so the 1 GB free Neon tier
          stays comfortable. The 20-year price history lives in a local ZSTD Parquet archive read by
          DuckDB on the Mac (never uploaded to Postgres); only compact study snapshots are stored
          here.
        </p>
      </Panel>

      {/* Phase 7 · Operations: ops_v1.0 alerts, backups & personal workspace */}
      <Panel className="mb-5">
        <PanelHeader
          eyebrow="Operations · ops_v1.0"
          title="Health alerts, backups & personal workspace"
          subtitle={
            <>
              <code className="rounded bg-surface-muted px-1 text-[10.5px]">alphadesk alert-health</code>{" "}
              re-checks every dataset status, failed or partial run, EOD session gap, new price anomaly,
              database-size threshold and backup age, then pushes a Telegram digest only when the issue
              fingerprint changes. This panel reads the last stored digest and backup metadata — nothing here
              is live.
            </>
          }
          right={
            <>
              <Badge tone={opsMeta.tone} dot>
                Digest {opsMeta.label}
              </Badge>
              <Badge tone={telegramConfigured ? "brand" : "neutral"} dot>
                Telegram {telegramConfigured ? "configured" : "not configured"}
              </Badge>
            </>
          }
        />

        <div className="grid grid-cols-1 gap-3 px-5 py-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile
            label="Latest digest"
            value={opsDetails ? opsMeta.label : "Not run yet"}
            tone={
              opsMeta.tone === "pos"
                ? "pos"
                : opsMeta.tone === "neg"
                  ? "neg"
                  : opsMeta.tone === "warn"
                    ? "warn"
                    : "neutral"
            }
            sub={
              opsDetails?.checked_at ? (
                <>
                  Checked {fmtDateTimeIST(opsDetails.checked_at)}
                  {latestEod ? ` · latest EOD ${fmtDateIN(latestEod)}` : ""}
                  {expectedSession ? ` (expected ${fmtDateIN(expectedSession)})` : ""}
                </>
              ) : (
                <>
                  Run <code className="rounded bg-surface-muted px-1 text-[10.5px]">alphadesk alert-health</code>{" "}
                  after the evening sync.
                </>
              )
            }
          />
          <StatTile
            label="Open issues in digest"
            value={opsDetails ? fmtNum(opsIssueCount, 0) : "—"}
            tone={!opsDetails ? "neutral" : opsIssueCount > 0 ? (opsMeta.tone === "neg" ? "neg" : "warn") : "pos"}
            sub="Warnings keep the digest row Delayed · critical issues set it to Update Failed."
          />
          <StatTile
            label="Telegram health alerts"
            value={telegramConfigured ? "On" : "Off"}
            tone={telegramConfigured ? "brand" : "neutral"}
            sub={
              opsDetails?.last_alert_at ? (
                <>
                  Last alert {fmtDateTimeIST(opsDetails.last_alert_at)} · {opsDetails.last_alert_status ?? "—"}
                  {opsDetails.last_alert_error ? ` · last error: ${opsDetails.last_alert_error}` : ""}
                </>
              ) : telegramConfigured ? (
                "Configured; no alert has been sent yet. The first healthy run stores the baseline fingerprint."
              ) : (
                "Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in engine/.env and run alphadesk test-telegram."
              )
            }
          />
          <StatTile
            label="Latest local backup"
            value={
              backupDetails?.latest_backup_at
                ? backupAgeDays !== null
                  ? `${fmtNum(backupAgeDays, 1)} days old`
                  : "Recorded"
                : "None recorded"
            }
            tone={backupDetails?.latest_backup_at ? backupTone : "neutral"}
            sub={
              backupDetails?.file
                ? `${backupDetails.file} · ${backupDetails.size_mb !== null && backupDetails.size_mb !== undefined ? `${fmtNum(backupDetails.size_mb, 2)} MB` : "size —"} · ${fmtNum(backupDetails.total_rows ?? null, 0)} rows`
                : "No alphadesk backup has been recorded in ops_backups yet."
            }
          />
        </div>

        {opsIssues.length > 0 && (
          <div className="border-t border-line px-5 py-4">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
              Issues in the latest digest
            </div>
            <ul className="space-y-1.5">
              {opsIssues.map((issue, idx) => (
                <li
                  key={`${issue.code ?? "issue"}-${idx}`}
                  className="flex flex-wrap items-start gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2"
                >
                  <Badge tone={issue.severity === "critical" ? "neg" : "warn"} dot>
                    {issue.severity === "critical" ? "Critical" : "Warning"}
                  </Badge>
                  <div className="min-w-0 flex-1 text-[12px] leading-relaxed">
                    <span className="font-medium text-ink">{issue.title ?? issue.code ?? "Issue"}</span>
                    {issue.detail && <span className="text-muted"> — {issue.detail}</span>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid grid-cols-1 border-t border-line lg:grid-cols-2">
          <div className="px-5 py-4 lg:border-r lg:border-line">
            <div className="flex flex-wrap items-center gap-2">
              <DatabaseBackup className="h-4 w-4 text-brand" aria-hidden />
              <h3 className="text-[13px] font-semibold text-ink">Local backup archive</h3>
              <FreshnessBadge status={opsBackupStatus} />
            </div>
            {!backupDetails || !backupDetails.file ? (
              <p className="mt-2 text-xs leading-relaxed text-muted">
                No local backup has been recorded yet. From{" "}
                <code className="rounded bg-surface-muted px-1 text-[11px]">engine/</code> run{" "}
                <code className="rounded bg-surface-muted px-1 text-[11px]">.venv/bin/alphadesk backup</code>. The
                gzipped JSONL archive is written to{" "}
                <code className="rounded bg-surface-muted px-1 text-[11px]">data/backups/</code> on the Mac (gitignored,
                never uploaded) and includes every table, including watchlists and journal entries.
              </p>
            ) : (
              <>
                <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[12px]">
                  <dt className="text-subtle">Archive</dt>
                  <dd className="min-w-0 break-all font-mono text-[11.5px] text-ink">{backupDetails.file}</dd>
                  <dt className="text-subtle">Created</dt>
                  <dd className="text-ink">
                    {backupDetails.latest_backup_at ? fmtDateTimeIST(backupDetails.latest_backup_at) : "—"}
                    {backupAgeDays !== null ? ` · ${fmtNum(backupAgeDays, 1)} days ago` : ""}
                  </dd>
                  <dt className="text-subtle">Contents</dt>
                  <dd className="tabular-nums text-ink">
                    {backupDetails.size_mb !== null && backupDetails.size_mb !== undefined
                      ? `${fmtNum(backupDetails.size_mb, 2)} MB`
                      : "size —"}{" "}
                    · {fmtNum(backupDetails.total_rows ?? null, 0)} rows · {fmtNum(backupDetails.table_count ?? null, 0)} tables
                  </dd>
                  <dt className="text-subtle">SHA-256</dt>
                  <dd className="min-w-0 break-all font-mono text-[10.5px] text-muted" title={backupDetails.sha256 ?? undefined}>
                    {backupDetails.sha256 ? `${backupDetails.sha256.slice(0, 32)}…` : "—"}
                  </dd>
                  <dt className="text-subtle">Retention</dt>
                  <dd className="text-ink">
                    Keep last {fmtNum(backupDetails.retention_keep ?? null, 0)} archives ·{" "}
                    {backupDetails.kept_archives?.length ?? 0} present · remote sync{" "}
                    {backupDetails.remote_sync ? "on" : "off"}
                  </dd>
                  <dt className="text-subtle">Restore</dt>
                  <dd className="min-w-0 break-all font-mono text-[11px] text-ink">
                    {backupDetails.restore_command ?? "—"}
                  </dd>
                </dl>
                <p className="mt-2.5 text-[11px] leading-relaxed text-subtle">
                  The archive lives only on the Mac. Postgres stores just this metadata row; restoring
                  replaces the database contents with the archive (integrity checked against the footer before
                  a single row changes). Treat the archive as private — it contains your journal notes.
                </p>
              </>
            )}
          </div>

          <div className="px-5 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <Star className="h-4 w-4 text-brand" aria-hidden />
              <h3 className="text-[13px] font-semibold text-ink">Personal workspace</h3>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              Single-owner tables in the same database — no accounts, no sharing, no broker login or order
              placement. All are included in every{" "}
              <code className="rounded bg-surface-muted px-1 text-[10.5px]">alphadesk backup</code>.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatTile
                label="Watchlist symbols"
                value={watchlistCount !== null ? fmtNum(watchlistCount, 0) : "—"}
                tone={watchlistCount ? "brand" : "neutral"}
                sub={
                  <>
                    <Link
                      href="/watchlist"
                      className="font-medium text-brand underline decoration-brand/30 underline-offset-2 hover:text-brand-strong"
                    >
                      Open Watchlist
                    </Link>{" "}
                    — star stocks, add a note.
                  </>
                }
              />
              <StatTile
                label="Journal entries"
                value={journalCount !== null ? fmtNum(journalCount, 0) : "—"}
                tone={journalCount ? "brand" : "neutral"}
                sub={
                  <>
                    <Link
                      href="/journal"
                      className="inline-flex items-center gap-1 font-medium text-brand underline decoration-brand/30 underline-offset-2 hover:text-brand-strong"
                    >
                      <BookOpen className="h-3 w-3" aria-hidden />
                      Open Journal
                    </Link>{" "}
                    — optional manual trade log.
                  </>
                }
              />
              <StatTile
                label="Saved screener presets"
                value={presetsCount !== null ? fmtNum(presetsCount, 0) : "—"}
                tone={presetsCount ? "brand" : "neutral"}
                sub={
                  <>
                    <Link
                      href="/screeners?view=custom"
                      className="font-medium text-brand underline decoration-brand/30 underline-offset-2 hover:text-brand-strong"
                    >
                      Open Screeners
                    </Link>{" "}
                    — saved custom-filter presets (filters only, recomputed on apply).
                  </>
                }
              />
              <StatTile
                label="Intraday breadth samples"
                value={intradayCount !== null ? fmtNum(intradayCount, 0) : "—"}
                tone={intradayCount ? "brand" : "neutral"}
                sub={
                  <>
                    <Link
                      href="/breadth"
                      className="font-medium text-brand underline decoration-brand/30 underline-offset-2 hover:text-brand-strong"
                    >
                      Open Market Breadth
                    </Link>{" "}
                    — optional 5-minute aggregate rows (no per-stock ticks).
                  </>
                }
              />
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-subtle">
              The health digest stores only the counts of watchlist symbols and journal entries. Your notes stay in
              Postgres and in local backups.
            </p>
          </div>
        </div>

        <div className="border-t border-line px-5 py-4">
          <Callout tone="info" title="What triggers a Telegram alert">
            Any dataset not Current, a failed or partial run in the last 24 hours, an EOD session gap after 19:00
            IST, new unverified anomalies in the last 7 days, stale indicators/breadth/flows, database size above{" "}
            <span className="font-medium text-ink">80% (warning) / 90% (critical)</span> of the 1 GB free Neon tier, or a
            backup older than 8 days / missing. Duplicate fingerprints are skipped, and a cleared issue sends one
            recovery message. Options:{" "}
            <code className="rounded bg-surface-muted px-1 text-[10.5px]">--dry-run</code> (print, don&apos;t send or
            store), <code className="rounded bg-surface-muted px-1 text-[10.5px]">--force</code> (send even if
            unchanged), <code className="rounded bg-surface-muted px-1 text-[10.5px]">--no-telegram</code> (record only).
          </Callout>
        </div>
      </Panel>

      {/* Exceptions */}
      <Panel className="mb-5">
        <PanelHeader
          eyebrow="Exceptions"
          title="Runs that need attention"
          subtitle="Every run whose status is not success, already-present or skipped-holiday. A Bhavcopy 404 is recorded as MISSING_SOURCE and never auto-marks the calendar as a holiday."
          right={
            exceptions.length > 0 ? (
              <Badge tone="warn" dot>
                {exceptions.length} exception{exceptions.length === 1 ? "" : "s"}
              </Badge>
            ) : (
              <Badge tone="pos" dot>
                Clean
              </Badge>
            )
          }
        />
        {exceptions.length === 0 ? (
          <div className="px-5 py-6 text-xs text-muted">
            No failed, partial or missing-source runs are recorded.
          </div>
        ) : (
          <div className="thin-scroll overflow-x-auto px-5 py-2">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Started (IST)</th>
                  <th className={TH}>Job</th>
                  <th className={TH}>Target</th>
                  <th className={TH}>Status</th>
                  <th className={cn(TH, "text-right")}>Rows</th>
                  <th className={TH}>Message</th>
                </tr>
              </thead>
              <tbody>
                {exceptions.map((r) => {
                  const meta = runStatusMeta(r.status);
                  return (
                    <tr key={r.run_id} className="border-b border-line/70 last:border-0">
                      <td className={cn(TD, "text-[11px]")}>{fmtIstStamp(r.started_at)}</td>
                      <td className={cn(TD, "font-mono text-[11px]")}>{r.job_name}</td>
                      <td className={TD}>{r.target_date ? fmtDateIN(r.target_date) : "—"}</td>
                      <td className="px-3 py-2">
                        <Badge tone={meta.tone} dot>
                          {meta.label}
                        </Badge>
                      </td>
                      <td className={cn(TD, "text-right")}>{fmtNum(r.rows_upserted, 0)}</td>
                      <td className="min-w-[220px] max-w-[520px] whitespace-normal px-3 py-2 text-[11px] leading-snug text-muted">
                        {!r.error_message ? (
                          "—"
                        ) : r.error_message.length > 240 ? (
                          <details className="group">
                            <summary className="focus-ring cursor-pointer list-none rounded">
                              <span className="line-clamp-2 break-words">{r.error_message.slice(0, 240)}…</span>
                              <span className="mt-1 inline-block text-[10.5px] font-medium text-brand group-open:hidden">
                                Show full message
                              </span>
                            </summary>
                            <pre className="mt-1.5 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface-muted px-2.5 py-2 font-mono text-[10.5px] leading-relaxed text-ink">
                              {r.error_message}
                            </pre>
                          </details>
                        ) : (
                          <span className="break-words">{r.error_message}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="px-5 pb-4">
          <Callout tone="info" title="Verified one-off exchange calendar changes">
            <span className="font-medium text-ink">15 Jan 2026</span> was an NSE trading holiday
            (Maharashtra Municipal Corporation Election, circular NSE/CMTR/72260) — the Bhavcopy
            request returned 404, it was logged as missing source and later verified against the
            circular before being added to the calendar seed. <span className="font-medium text-ink">1
            Feb 2026 (Sunday)</span> was a special live session for the Union Budget (circular
            NSE/CMTR/72349) and is ingested as a trading session. Ordinary weekends and the seeded
            holiday list are skipped as holidays.
          </Callout>
        </div>
      </Panel>

      {/* Anomalies */}
      <Panel className="mb-5">
        <PanelHeader
          eyebrow="Price integrity"
          title="Unverified price anomalies"
          subtitle="A 1-day close move of at least ±35% with no matching verified NSE split or bonus. These rows stay in the data as published and are listed here for manual review — never silently adjusted."
          right={
            <Badge tone={anomalyCounts.active > 0 ? "warn" : "pos"} dot>
              {anomalyCounts.active} on active mainboard
            </Badge>
          }
        />
        {anomalyCounts.active === 0 ? (
          <div className="px-5 py-6 text-xs text-muted">
            No unverified anomalies on active mainboard scrips. Verified splits and bonuses from NSE
            corporate actions resolve matching jumps automatically.
          </div>
        ) : (
          <>
            <div className="thin-scroll max-h-[420px] overflow-auto px-5 py-2">
              <AnomalyTable rows={activeAnomalies} />
            </div>
            {anomalyCounts.active > activeAnomalies.length && (
              <div className="border-t border-line px-5 py-2.5 text-[11px] text-muted">
                Showing the {activeAnomalies.length} most recent of {fmtNum(anomalyCounts.active, 0)} unverified
                anomalies on active mainboard scrips.
              </div>
            )}
            <div className="flex items-start gap-2 border-t border-line px-5 py-3 text-[11px] leading-relaxed text-muted">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" aria-hidden />
              <span>
                Common causes: demergers, schemes of arrangement, capital reductions or mergers
                where the exchange price series has a genuine one-day discontinuity. If a verified
                split/bonus circular is synced later, the matching row is removed from this list
                automatically. The active universe only includes series EQ / BE / BZ scrips that are
                still trading and not ETFs or REITs, so these rows can affect breadth and indicators.
              </span>
            </div>
          </>
        )}

        {anomalyCounts.inactive > 0 && (
          <details className="group border-t border-line px-5 py-3">
            <summary className="focus-ring cursor-pointer list-none text-[11.5px] font-medium text-muted transition-colors hover:text-ink">
              <span className="mr-1.5 inline-block text-subtle transition-transform group-open:rotate-90">
                ▸
              </span>
              Show {anomalyCounts.inactive} flagged row{anomalyCounts.inactive === 1 ? "" : "s"} on
              inactive scrips outside the active universe (rights entitlements, suspended or
              delisted symbols)
            </summary>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              These symbols are kept in the price store and flagged for integrity, but they are
              excluded from breadth, indicators and the regime because they are not active
              mainboard stocks. Rights-entitlement symbols (e.g. <code>SYMBOL-RE</code>) routinely
              lapse or settle at large one-day discounts.
            </p>
            <div className="thin-scroll mt-2 max-h-[360px] overflow-auto">
              <AnomalyTable rows={inactiveAnomalies} compact />
            </div>
            {anomalyCounts.inactive > inactiveAnomalies.length && (
              <p className="mt-2 text-[11px] text-muted">
                Showing the {inactiveAnomalies.length} most recent of {fmtNum(anomalyCounts.inactive, 0)} flagged rows.
              </p>
            )}
          </details>
        )}
      </Panel>

      {/* Recent runs */}
      <Panel>
        <PanelHeader
          eyebrow="Audit log"
          title="Last 50 ingestion runs"
          subtitle="Every collector and recompute job writes one row here with row counts, duration and errors."
        />
        <div className="thin-scroll overflow-x-auto px-5 py-2">
          {runs.length === 0 ? (
            <EmptyState title="No runs recorded" message="Run `alphadesk daily` or `alphadesk backfill` to populate the audit log." />
          ) : (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Started (IST)</th>
                  <th className={TH}>Job</th>
                  <th className={TH}>Target</th>
                  <th className={TH}>Source</th>
                  <th className={TH}>Status</th>
                  <th className={cn(TH, "text-right")}>Rows in</th>
                  <th className={cn(TH, "text-right")}>Upserted</th>
                  <th className={cn(TH, "text-right")}>Rejected</th>
                  <th className={cn(TH, "text-right")}>Duration</th>
                  <th className={TH}>Message</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => {
                  const meta = runStatusMeta(r.status);
                  return (
                    <tr key={r.run_id} className="border-b border-line/70 last:border-0">
                      <td className={cn(TD, "text-[11px]")}>{fmtIstStamp(r.started_at)}</td>
                      <td className={cn(TD, "font-mono text-[11px]")}>{r.job_name}</td>
                      <td className={TD}>{r.target_date ? fmtDateIN(r.target_date) : "—"}</td>
                      <td className="max-w-[170px] truncate px-3 py-2 text-[11px] text-muted" title={r.source_name ?? undefined}>
                        {r.source_name ?? "—"}
                      </td>
                      <td className="px-3 py-2">
                        <Badge tone={meta.tone} dot>
                          {meta.label}
                        </Badge>
                      </td>
                      <td className={cn(TD, "text-right")}>{fmtNum(r.rows_in, 0)}</td>
                      <td className={cn(TD, "text-right")}>{fmtNum(r.rows_upserted, 0)}</td>
                      <td className={cn(TD, "text-right")}>{fmtNum(r.rows_rejected, 0)}</td>
                      <td className={cn(TD, "text-right")}>{fmtDuration(r.duration_ms)}</td>
                      <td className="max-w-[220px] truncate px-3 py-2 text-[11px] text-muted" title={r.error_message ?? undefined}>
                        {r.error_message ?? "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </Panel>
    </>
  );
}
