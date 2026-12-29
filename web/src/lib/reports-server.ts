import { query } from "./db";
import { cachedRead } from "./cache";

/**
 * Server-only data access for Phase 5 automated reports (`report_v1.0`).
 *
 * Every report row is an immutable snapshot written by the Python engine. The web app only
 * reads these snapshots — it never recomposes or edits a report. Client components must not
 * import this module at runtime; pass plain typed props instead.
 */

export type ReportType = "MORNING" | "PRELIM" | "FINAL" | "WEEKLY";
export type ReportStatus = "MORNING" | "PRELIMINARY" | "FINAL_VERIFIED" | "FINAL_PARTIAL" | "WEEKLY";

export interface ReportCover {
  nifty_close?: number | null;
  nifty_pct?: number | null;
  nifty_is_prelim?: boolean;
  bank_nifty_close?: number | null;
  bank_nifty_pct?: number | null;
  bank_nifty_is_prelim?: boolean;
  vix?: number | null;
  vix_pct?: number | null;
  breadth_label?: string | null;
  regime_label?: string | null;
  fii_net_cr?: number | null;
  dii_net_cr?: number | null;
  reference_session?: string | null;
}

export interface ReportKpi {
  label: string;
  value: string;
  delta?: string | null;
  tone?: string | null;
  sub?: string | null;
  status?: string | null;
  source?: string | null;
}

export interface ReportColumn {
  key: string;
  label: string;
  align?: "left" | "right" | null;
}

export interface ReportLinkItem {
  title: string;
  url: string;
  source?: string | null;
  published_at?: string | null;
}

export interface ReportSparkPoint {
  date: string;
  close: number;
}

export interface ReportBlock {
  type: "paragraph" | "kpis" | "table" | "bullets" | "callout" | "links" | "sparkline" | string;
  // paragraph
  text?: string | null;
  source?: string | null;
  // kpis / bullets / callout / links (narrowed by block type in the renderer)
  items?: Array<ReportKpi | ReportLinkItem | string>;
  // table
  title?: string | null;
  columns?: ReportColumn[];
  rows?: Array<Record<string, string | number | null | undefined>>;
  // bullets / links / callout
  note?: string | null;
  // sparkline
  points?: ReportSparkPoint[];
  change_pct?: number | null;
  // callout / bullets / links
  tone?: string | null;
  status?: string | null;
}

export interface ReportMissing {
  dataset: string;
  key: string;
  label: string;
  status: string;
  detail?: string | null;
  sections?: string[];
  required_for_final?: boolean;
}

export interface ReportSection {
  id: string;
  number: number;
  title: string;
  kicker?: string;
  summary?: string;
  blocks: ReportBlock[];
  sources?: string[];
  missing?: string[];
}

export interface ReportListItem {
  report_id: number;
  report_type: ReportType;
  report_date: string;
  revision: number;
  is_latest: boolean;
  status: ReportStatus;
  slot_label: string;
  title: string;
  subtitle: string | null;
  reference_session: string | null;
  generated_at: string;
  word_count: number;
  reading_minutes: number;
  formula_version: string;
  cover: ReportCover;
  missing_total: number;
  missing_pending: number;
  missing_unavailable: number;
  required_for_final_missing: number;
}

export interface ReportRevisionItem {
  report_id: number;
  revision: number;
  is_latest: boolean;
  status: ReportStatus;
  generated_at: string;
}

export interface ReportFull extends ReportListItem {
  content_hash: string;
  sections: ReportSection[];
  missing_inputs: ReportMissing[];
}

export interface ReportReaderPayload {
  report: ReportFull;
  revisions: ReportRevisionItem[];
  newer: ReportListItem | null;
  older: ReportListItem | null;
}

export interface ReportArchive {
  reports: ReportListItem[];
  counts: Record<"ALL" | ReportType, number>;
  freshness: ReportsFreshnessRow | null;
}

export interface ReportsFreshnessRow {
  dataset_key: string;
  display_name: string;
  status: string;
  latest_data_date: string | null;
  last_success_at: string | null;
  expected_cadence: string;
  row_count: number;
  warning_count: number;
  details_json: Record<string, unknown> | null;
}

const LIST_COLUMNS = `
  report_id,
  report_type,
  report_date::text AS report_date,
  revision,
  is_latest,
  status,
  slot_label,
  title,
  subtitle,
  reference_session::text AS reference_session,
  to_char(generated_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD"T"HH24:MI:SS') || '+05:30' AS generated_at,
  word_count,
  reading_minutes,
  formula_version,
  cover_json,
  missing_inputs_json
`;

interface RawReportRow {
  report_id: number;
  report_type: ReportType;
  report_date: string;
  revision: number;
  is_latest: boolean;
  status: ReportStatus;
  slot_label: string;
  title: string;
  subtitle: string | null;
  reference_session: string | null;
  generated_at: string;
  word_count: number;
  reading_minutes: number;
  formula_version: string;
  cover_json: ReportCover | null;
  missing_inputs_json: ReportMissing[] | null;
  content_hash?: string;
  sections_json?: ReportSection[] | null;
}

function toListItem(row: RawReportRow): ReportListItem {
  const missing = Array.isArray(row.missing_inputs_json) ? row.missing_inputs_json : [];
  return {
    report_id: Number(row.report_id),
    report_type: row.report_type,
    report_date: row.report_date,
    revision: Number(row.revision),
    is_latest: Boolean(row.is_latest),
    status: row.status,
    slot_label: row.slot_label,
    title: row.title,
    subtitle: row.subtitle,
    reference_session: row.reference_session,
    generated_at: row.generated_at,
    word_count: Number(row.word_count ?? 0),
    reading_minutes: Number(row.reading_minutes ?? 1),
    formula_version: row.formula_version,
    cover: row.cover_json ?? {},
    missing_total: missing.length,
    missing_pending: missing.filter((m) => m.status === "Pending Update").length,
    missing_unavailable: missing.filter((m) => m.status === "Unavailable").length,
    required_for_final_missing: missing.filter((m) => m.required_for_final).length,
  };
}

function toFullReport(row: RawReportRow): ReportFull {
  return {
    ...toListItem(row),
    content_hash: row.content_hash ?? "",
    sections: Array.isArray(row.sections_json) ? row.sections_json : [],
    missing_inputs: Array.isArray(row.missing_inputs_json) ? row.missing_inputs_json : [],
  };
}

export function isReportType(value: string | null | undefined): value is ReportType {
  return value === "MORNING" || value === "PRELIM" || value === "FINAL" || value === "WEEKLY";
}

export interface ReportArchiveFilters {
  q?: string | null;
  from?: string | null;
  to?: string | null;
}

/** Latest editions (one per report_type + report_date), newest report date first. */
async function listLatestReportsImpl(limit = 120): Promise<ReportListItem[]> {
  const rows = await query<RawReportRow>(
    `SELECT ${LIST_COLUMNS}
     FROM reports
     WHERE is_latest = true
     ORDER BY report_date DESC,
              CASE report_type WHEN 'FINAL' THEN 0 WHEN 'WEEKLY' THEN 1 WHEN 'PRELIM' THEN 2 ELSE 3 END,
              generated_at DESC,
              report_id DESC
     LIMIT $1`,
    [Math.max(1, Math.min(500, Math.trunc(limit)))],
  );
  return rows.map(toListItem);
}

async function getReportsFreshnessImpl(): Promise<ReportsFreshnessRow | null> {
  const rows = await query<ReportsFreshnessRow>(
    `SELECT dataset_key, display_name, status,
            latest_data_date::text AS latest_data_date,
            to_char(last_success_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') AS last_success_at,
            expected_cadence, row_count, warning_count, details_json
     FROM dataset_freshness
     WHERE dataset_key = 'reports'
     LIMIT 1`,
  );
  return rows[0] ?? null;
}

async function getReportArchiveImpl(
  type: ReportType | null = null,
  filters: ReportArchiveFilters = {},
): Promise<ReportArchive> {
  const [rows, freshness] = await Promise.all([listLatestReports(300), getReportsFreshness()]);
  const counts: Record<"ALL" | ReportType, number> = {
    ALL: rows.length, MORNING: 0, PRELIM: 0, FINAL: 0, WEEKLY: 0,
  };
  for (const r of rows) counts[r.report_type] = (counts[r.report_type] ?? 0) + 1;
  const q = (filters.q ?? "").trim().toLowerCase();
  const from = filters.from && /^\d{4}-\d{2}-\d{2}$/.test(filters.from) ? filters.from : null;
  const to = filters.to && /^\d{4}-\d{2}-\d{2}$/.test(filters.to) ? filters.to : null;
  let reports = type ? rows.filter((r) => r.report_type === type) : rows;
  if (from) reports = reports.filter((r) => r.report_date >= from);
  if (to) reports = reports.filter((r) => r.report_date <= to);
  if (q) {
    reports = reports.filter((r) =>
      [r.title, r.subtitle ?? "", r.slot_label, r.report_date].join(" ").toLowerCase().includes(q),
    );
  }
  return { reports, counts, freshness };
}

async function getReportByIdImpl(rawId: string | number): Promise<ReportReaderPayload | null> {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) return null;

  const rows = await query<RawReportRow>(
    `SELECT ${LIST_COLUMNS}, content_hash, sections_json
     FROM reports
     WHERE report_id = $1
     LIMIT 1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  const report = toFullReport(row);

  const [revisions, latest] = await Promise.all([
    query<ReportRevisionItem>(
      `SELECT report_id, revision, is_latest, status,
              to_char(generated_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD"T"HH24:MI:SS') || '+05:30' AS generated_at
       FROM reports
       WHERE report_type = $1 AND report_date = $2::date
       ORDER BY revision DESC`,
      [report.report_type, report.report_date],
    ),
    listLatestReports(200),
  ]);

  let newer: ReportListItem | null = null;
  let older: ReportListItem | null = null;
  const idx = latest.findIndex((r) => r.report_id === report.report_id);
  if (idx >= 0) {
    newer = idx > 0 ? latest[idx - 1] : null;
    older = idx < latest.length - 1 ? latest[idx + 1] : null;
  }

  return {
    report,
    revisions: revisions.map((r) => ({ ...r, report_id: Number(r.report_id), revision: Number(r.revision) })),
    newer,
    older,
  };
}

/** Latest report per slot type (used on the dashboard and API summaries). */
async function getLatestReportsByTypeImpl(): Promise<Partial<Record<ReportType, ReportListItem>>> {
  const rows = await listLatestReports(60);
  const out: Partial<Record<ReportType, ReportListItem>> = {};
  for (const r of rows) {
    if (!out[r.report_type]) out[r.report_type] = r;
  }
  return out;
}

// Cached read models (see lib/cache.ts). Personal data is never cached.
export const listLatestReports = cachedRead("listLatestReports", 60, listLatestReportsImpl);
export const getReportsFreshness = cachedRead("getReportsFreshness", 60, getReportsFreshnessImpl);
export const getReportArchive = cachedRead("getReportArchive", 60, getReportArchiveImpl);
export const getReportById = cachedRead("getReportById", 300, getReportByIdImpl);
export const getLatestReportsByType = cachedRead("getLatestReportsByType", 60, getLatestReportsByTypeImpl);
