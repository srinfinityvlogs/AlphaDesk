import { query } from "./db";
import { cachedRead, EOD_CACHE_SECONDS } from "./cache";
import { toIsoDate } from "./format";
import type { ConcallDetail, ConcallRow, ConcallsPayload } from "./concalls";

/**
 * Server-only data access for earnings con-calls (Wave B3).
 * Shared EOD data — cached via cachedRead. The concalls table is additive;
 * until the owner runs `alphadesk sync-concalls` it may not exist on Neon,
 * so every query first checks to_regclass and degrades to an empty state.
 */

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

async function tableReady(): Promise<boolean> {
  const rows = await query<{ reg: string | null }>(
    `SELECT to_regclass('public.concalls')::text AS reg`,
  );
  return rows[0]?.reg != null;
}

function mapRow(r: Record<string, unknown>): ConcallRow {
  return {
    symbol: String(r.symbol),
    company_name: String(r.company_name ?? ""),
    sector_name: (r.sector_name as string | null) ?? null,
    call_date: toIsoDate(r.call_date) ?? "",
    call_time: (r.call_time as string | null) ?? null,
    quarter: (r.quarter as string | null) ?? null,
    title: (r.title as string | null) ?? null,
    transcript_url: (r.transcript_url as string | null) ?? null,
    presentation_url: (r.presentation_url as string | null) ?? null,
    recording_url: (r.recording_url as string | null) ?? null,
    has_summary: Boolean(r.has_summary),
    summary_method: (r.summary_method as string | null) ?? null,
  };
}

const ROW_COLS = `
  s.symbol, s.company_name, sec.name AS sector_name,
  c.call_date::text AS call_date, c.call_time, c.quarter, c.title,
  c.transcript_url, c.presentation_url, c.recording_url,
  (c.summary_json IS NOT NULL AND json_typeof(c.summary_json) = 'object') AS has_summary,
  c.summary_json->>'method' AS summary_method
`;

const ROW_FROM = `
  FROM concalls c
  JOIN stocks s ON s.stock_id = c.stock_id
  LEFT JOIN sectors sec ON sec.sector_id = s.sector_id
`;

const ROW_SELECT = `SELECT ${ROW_COLS} ${ROW_FROM}`;

async function getConcallsImpl(): Promise<ConcallsPayload> {
  const computedAt = new Date().toISOString();
  if (!(await tableReady())) {
    return { tableReady: false, upcoming: [], past: [], withSummary: [], computedAt };
  }
  const summaryWhere =
    "WHERE c.summary_json IS NOT NULL AND json_typeof(c.summary_json) = 'object'";
  const [upcoming, past, withSummary] = await Promise.all([
    query<Record<string, unknown>>(
      `${ROW_SELECT} WHERE c.call_date >= CURRENT_DATE ORDER BY c.call_date, s.symbol LIMIT 300`,
    ),
    query<Record<string, unknown>>(
      `${ROW_SELECT} WHERE c.call_date < CURRENT_DATE ORDER BY c.call_date DESC, s.symbol LIMIT 300`,
    ),
    query<Record<string, unknown>>(
      `${ROW_SELECT} ${summaryWhere} ORDER BY c.call_date DESC, s.symbol LIMIT 300`,
    ),
  ]);
  return {
    tableReady: true,
    upcoming: upcoming.map(mapRow),
    past: past.map(mapRow),
    withSummary: withSummary.map(mapRow),
    computedAt,
  };
}

export const getConcalls = cachedRead("concalls", EOD_CACHE_SECONDS, getConcallsImpl);

async function getConcallDetailImpl(
  symbol: string,
  date: string | null,
): Promise<ConcallDetail | null> {
  if (!(await tableReady())) return null;
  const rows = await query<Record<string, unknown>>(
    `SELECT ${ROW_COLS}, c.summary_json, c.stock_id ${ROW_FROM}
     WHERE s.symbol = $1 AND ($2::date IS NULL OR c.call_date = $2::date)
     ORDER BY c.call_date DESC LIMIT 1`,
    [symbol.toUpperCase(), date],
  );
  if (!rows.length) return null;
  const r = rows[0];
  const stockId = Number(r.stock_id);
  const [results, others] = await Promise.all([
    query<Record<string, unknown>>(
      `SELECT period_end::text AS period_end, fy_label, revenue_cr::float8 AS revenue_cr,
              net_profit_cr::float8 AS net_profit_cr, opm_pct::float8 AS opm_pct,
              eps::float8 AS eps, sales_yoy_pct::float8 AS sales_yoy_pct,
              profit_yoy_pct::float8 AS profit_yoy_pct
       FROM financial_results
       WHERE stock_id = $1
       ORDER BY period_end DESC,
                CASE WHEN basis = 'CONSOLIDATED' THEN 0 ELSE 1 END
       LIMIT 8`,
      [stockId],
    ),
    query<Record<string, unknown>>(
      `${ROW_SELECT} WHERE c.stock_id = $1 AND c.call_date <> $2::date
       ORDER BY c.call_date DESC LIMIT 12`,
      [stockId, toIsoDate(r.call_date)],
    ),
  ]);
  // Dedupe results to one row per period (consolidated preferred above).
  const seen = new Set<string>();
  const deduped = results.filter((x) => {
    const k = toIsoDate(x.period_end) ?? "";
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return {
    ...mapRow(r),
    summary: (r.summary_json as ConcallDetail["summary"]) ?? null,
    results: deduped.map((x) => ({
      period_end: toIsoDate(x.period_end) ?? "",
      fy_label: String(x.fy_label ?? ""),
      revenue_cr: numOrNull(x.revenue_cr),
      net_profit_cr: numOrNull(x.net_profit_cr),
      opm_pct: numOrNull(x.opm_pct),
      eps: numOrNull(x.eps),
      sales_yoy_pct: numOrNull(x.sales_yoy_pct),
      profit_yoy_pct: numOrNull(x.profit_yoy_pct),
    })),
    otherCalls: others.map(mapRow),
  };
}

export const getConcallDetail = cachedRead(
  "concall-detail",
  EOD_CACHE_SECONDS,
  getConcallDetailImpl,
);
