import { query, configuredDbStatus } from "./db";
import { cachedRead } from "./cache";
import { toIsoDate } from "./format";
import {
  RRG_BENCHMARK_SYMBOLS,
  clamp,
  isRrgBenchmark,
  isRrgMode,
  isRrgTimeframe,
  rrgDaysFor,
  type RrgEntity,
  type RrgMode,
  type RrgPoint,
  type RrgTimeframe,
  type SectorRrgPayload,
} from "./sectors";

export interface IndexCardData {
  symbol: string;
  name: string;
  latestDate: string | null;
  close: number;
  pointsChange: number | null;
  pctChange: number | null;
  peRatio: number | null;
  pbRatio: number | null;
  divYield: number | null;
  pctBelow1YHigh: number | null;
  sparkline: Array<[string, number]>; // [date, close] tuples
}

export interface FreshnessRow {
  dataset_key: string;
  display_name: string;
  status: string;
  latest_data_date: string | null;
  last_success_at: string | null;
  expected_cadence: string;
  row_count: number;
  warning_count: number;
  source_id: number | null;
  source_name: string | null;
  classification: string | null;
  details_json: Record<string, unknown> | null;
}

export interface BreadthRow {
  trade_date: string;
  universe: string;
  advances: number;
  declines: number;
  unchanged: number;
  total_stocks: number;
  ad_ratio: number | null;
  n_elig_20dma: number;
  above_20dma: number;
  below_20dma: number;
  pct_above_20dma: number | null;
  n_elig_50dma: number;
  above_50dma: number;
  below_50dma: number;
  pct_above_50dma: number | null;
  n_elig_200dma: number;
  above_200dma: number;
  below_200dma: number;
  pct_above_200dma: number | null;
  up_4p5_pct: number;
  down_4p5_pct: number;
  up_20pct_5d: number;
  down_20pct_5d: number;
  up_20pct_10d: number;
  down_20pct_10d: number;
  nh_1m: number;
  nl_1m: number;
  nh_3m: number;
  nl_3m: number;
  nh_6m: number;
  nl_6m: number;
  nh_52w: number;
  nl_52w: number;
  stage_breakout: number;
  stage_uptrend: number;
  stage_pullback: number;
  stage_sideways: number;
  stage_downtrend: number;
  breadth_label: string;
  regime_score: number | null;
  regime_label: string | null;
  regime_json: {
    trend_score: number;
    breadth_score: number;
    trend_checks: Array<{ key: string; label: string; passed: boolean; available: boolean; value?: number | string | null }>;
    breadth_checks: Array<{ key: string; label: string; passed: boolean; available: boolean; value?: number | string | null }>;
  } | null;
  cap_breakdown_json: {
    cap_source: string;
    tiers: Array<{
      tier: string;
      count: number;
      n_50dma: number;
      pct_above_50dma: number | null;
      n_200dma: number;
      pct_above_200dma: number | null;
      advances: number;
      declines: number;
    }>;
  } | null;
  sector_breadth_json: Array<{
    sector: string;
    count: number;
    advances: number;
    declines: number;
    pct_above_50dma: number | null;
    pct_above_200dma: number | null;
    avg_ret_1d: number | null;
  }> | null;
  formula_version: string;
}

const BENCHMARK_SYMBOLS = ["NIFTY_50", "NIFTY_500", "NIFTY_MIDCAP_150", "NIFTY_SMALLCAP_250"];

async function getBenchmarkCardsImpl(): Promise<IndexCardData[]> {
  const rows = await query<{
    symbol: string;
    name: string;
    trade_date: string;
    close: number;
    high: number | null;
    points_change: number | null;
    pct_change: number | null;
    pe_ratio: number | null;
    pb_ratio: number | null;
    div_yield: number | null;
  }>(
    `
    SELECT i.symbol, i.name, d.trade_date::text AS trade_date, d.close, d.high,
           d.points_change, d.pct_change, d.pe_ratio, d.pb_ratio, d.div_yield
    FROM index_daily d
    JOIN indices i ON i.index_id = d.index_id
    WHERE i.symbol = ANY($1)
      AND d.trade_date >= CURRENT_DATE - INTERVAL '430 days'
    ORDER BY i.symbol, d.trade_date ASC
    `,
    [BENCHMARK_SYMBOLS],
  );

  const grouped = new Map<string, typeof rows>();
  for (const r of rows) {
    const arr = grouped.get(r.symbol) ?? [];
    arr.push(r);
    grouped.set(r.symbol, arr);
  }

  const out: IndexCardData[] = [];
  for (const sym of BENCHMARK_SYMBOLS) {
    const series = grouped.get(sym);
    if (!series || series.length === 0) continue;
    const latest = series[series.length - 1];
    const last252 = series.slice(-252);
    const high1Y = Math.max(...last252.map((x) => Number(x.high ?? x.close)));
    const pctBelow = high1Y > 0 ? ((Number(latest.close) / high1Y) - 1) * 100 : null;
    out.push({
      symbol: latest.symbol,
      name: latest.name,
      latestDate: toIsoDate(latest.trade_date),
      close: Number(latest.close),
      pointsChange: latest.points_change !== null ? Number(latest.points_change) : null,
      pctChange: latest.pct_change !== null ? Number(latest.pct_change) : null,
      peRatio: latest.pe_ratio !== null ? Number(latest.pe_ratio) : null,
      pbRatio: latest.pb_ratio !== null ? Number(latest.pb_ratio) : null,
      divYield: latest.div_yield !== null ? Number(latest.div_yield) : null,
      pctBelow1YHigh: pctBelow !== null ? Number(pctBelow.toFixed(2)) : null,
      sparkline: series.slice(-60).map((x): [string, number] => [toIsoDate(x.trade_date) ?? "", Math.round(Number(x.close) * 100) / 100]),
    });
  }
  return out;
}

async function getFreshnessMapImpl(): Promise<Record<string, FreshnessRow>> {
  const rows = await query<FreshnessRow>(`
    SELECT f.dataset_key, f.display_name, f.status,
           f.latest_data_date::text AS latest_data_date,
           to_char(f.last_success_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') AS last_success_at,
           f.expected_cadence, f.row_count, f.warning_count, f.source_id, f.details_json,
           s.name AS source_name, s.classification
    FROM dataset_freshness f
    LEFT JOIN data_sources s ON s.source_id = f.source_id
    ORDER BY f.dataset_key ASC
  `);
  const map: Record<string, FreshnessRow> = {};
  for (const r of rows) map[r.dataset_key] = r;
  return map;
}

export interface DataSourceRecord {
  source_id: number;
  code: string;
  name: string;
  base_url: string;
  classification: string;
  expected_schedule: string;
  terms_note: string | null;
  personal_only: boolean;
}

async function getDataSourcesImpl(): Promise<{
  sources: DataSourceRecord[];
  datasets: FreshnessRow[];
}> {
  const [sources, freshness] = await Promise.all([
    query<DataSourceRecord>(`
      SELECT source_id, code, name, base_url, classification, expected_schedule,
             terms_note, personal_only
      FROM data_sources
      ORDER BY source_id ASC
    `),
    getFreshnessMap().then((m) => Object.values(m)),
  ]);
  return { sources, datasets: freshness };
}

export interface StockSnapshot {
  stock_id: number;
  symbol: string;
  isin: string | null;
  company_name: string;
  series: string;
  is_active: boolean;
  is_etf_or_reit: boolean;
  amfi_category: string | null;
  cap_source: string | null;
  sector_name: string | null;
  updated_at: string | null;
  trade_date: string | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  prev_close: number | null;
  volume: number | null;
  traded_value_cr: number | null;
  trades_count: number | null;
  delivery_qty: number | null;
  delivery_pct: number | null;
  adj_factor: number | null;
  indicator_date: string | null;
  ret_1d: number | null;
  ret_1w: number | null;
  ret_1m: number | null;
  ret_3m: number | null;
  ret_6m: number | null;
  ret_12m: number | null;
  rsi_14: number | null;
  sma_50: number | null;
  sma_200: number | null;
  pct_from_52wh: number | null;
  rs_rank: number | null;
  stage: string | null;
  indicator_formula_version: string | null;
  // ind_v1.1 additions
  listing_date: string | null;
  sector_id: number | null;
  sma_10: number | null;
  ema_10: number | null;
  ema_20: number | null;
  ema_21: number | null;
  at20_cr: number | null;
  vol_ratio_20: number | null;
  pct_from_ath: number | null;
  gap_pct: number | null;
  ret_10d: number | null;
  is_nh_3m: boolean | null;
  is_nh_52w: boolean | null;
  range_10d_pct: number | null;
  range_30d_pct: number | null;
  range_60d_pct: number | null;
  setup_flags: string[] | null;
  weekly_setup_flags: string[] | null;
  is_weekly_inside: boolean | null;
}

export async function getStockSnapshot(symbol: string): Promise<StockSnapshot | null> {
  const rows = await query<StockSnapshot>(
    `
    SELECT s.stock_id, s.symbol, s.isin, s.company_name, s.series, s.is_active, s.is_etf_or_reit,
           NULLIF(s.amfi_category, '') AS amfi_category, s.cap_source, sec.name AS sector_name,
           s.sector_id, to_char(s.listing_date, 'YYYY-MM-DD') AS listing_date,
           to_char(s.updated_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS updated_at,
           p.trade_date::text AS trade_date, p.open, p.high, p.low, p.close, p.prev_close,
           p.volume, p.traded_value_cr, p.trades_count, p.delivery_qty, p.delivery_pct, p.adj_factor,
           i.trade_date::text AS indicator_date, i.ret_1d, i.ret_1w, i.ret_1m, i.ret_3m, i.ret_6m,
           i.ret_12m, i.rsi_14, i.sma_50, i.sma_200, i.pct_from_52wh, i.rs_rank, i.stage,
           i.formula_version AS indicator_formula_version,
           i.sma_10::float8 AS sma_10, i.ema_10::float8 AS ema_10, i.ema_20::float8 AS ema_20,
           i.ema_21::float8 AS ema_21, i.at20_cr::float8 AS at20_cr,
           i.vol_ratio_20::float8 AS vol_ratio_20, i.pct_from_ath::float8 AS pct_from_ath,
           i.gap_pct::float8 AS gap_pct, i.ret_10d::float8 AS ret_10d,
           i.is_nh_3m, i.is_nh_52w,
           i.range_10d_pct::float8 AS range_10d_pct, i.range_30d_pct::float8 AS range_30d_pct,
           i.range_60d_pct::float8 AS range_60d_pct,
           i.setup_flags, i.weekly_setup_flags, i.is_weekly_inside
    FROM stocks s
    LEFT JOIN sectors sec ON sec.sector_id = s.sector_id
    LEFT JOIN LATERAL (
      SELECT trade_date, open, high, low, close, prev_close, volume, traded_value_cr,
             trades_count, delivery_qty, delivery_pct, adj_factor
      FROM daily_prices dp
      WHERE dp.stock_id = s.stock_id
      ORDER BY dp.trade_date DESC
      LIMIT 1
    ) p ON TRUE
    LEFT JOIN LATERAL (
      SELECT trade_date, ret_1d, ret_1w, ret_1m, ret_3m, ret_6m, ret_12m, rsi_14, sma_50,
             sma_200, pct_from_52wh, rs_rank, stage, formula_version,
             sma_10, ema_10, ema_20, ema_21, at20_cr, vol_ratio_20, pct_from_ath, gap_pct, ret_10d,
             is_nh_3m, is_nh_52w, range_10d_pct, range_30d_pct, range_60d_pct,
             setup_flags, weekly_setup_flags, is_weekly_inside
      FROM stock_indicators_daily si
      WHERE si.stock_id = s.stock_id
      ORDER BY si.trade_date DESC
      LIMIT 1
    ) i ON TRUE
    WHERE UPPER(s.symbol) = UPPER($1)
    LIMIT 1
    `,
    [symbol.trim()],
  );
  return rows[0] ?? null;
}

async function suggestStocksImpl(term: string, limit = 6): Promise<
  Array<{ symbol: string; company_name: string; series: string }>
> {
  const clean = term.trim();
  if (!clean) return [];
  const pattern = `%${clean}%`;
  return query<{ symbol: string; company_name: string; series: string }>(
    `
    SELECT symbol, company_name, series
    FROM stocks
    WHERE UPPER(symbol) LIKE UPPER($1) OR UPPER(company_name) LIKE UPPER($1)
    ORDER BY (UPPER(symbol) = UPPER($2)) DESC, is_active DESC, symbol ASC
    LIMIT $3
    `,
    [pattern, clean, limit],
  );
}

async function getBreadthHistoryImpl(limit = 260): Promise<BreadthRow[]> {
  // Only the latest session renders the regime, cap-tier and sector breakdowns,
  // so the JSON blobs are selected for that row only instead of being fetched
  // for every session and discarded in JS.
  const rows = await query<BreadthRow>(
    `
    WITH picked AS (
      SELECT *
      FROM market_breadth_daily
      WHERE universe = 'NSE_MAIN'
      ORDER BY trade_date DESC
      LIMIT $1
    ),
    latest AS (SELECT MAX(trade_date) AS dt FROM picked)
    SELECT p.trade_date::text AS trade_date, p.universe,
           p.advances, p.declines, p.unchanged, p.total_stocks, p.ad_ratio,
           p.n_elig_20dma, p.above_20dma, p.below_20dma, p.pct_above_20dma,
           p.n_elig_50dma, p.above_50dma, p.below_50dma, p.pct_above_50dma,
           p.n_elig_200dma, p.above_200dma, p.below_200dma, p.pct_above_200dma,
           p.up_4p5_pct, p.down_4p5_pct, p.up_20pct_5d, p.down_20pct_5d,
           p.up_20pct_10d, p.down_20pct_10d,
           p.nh_1m, p.nl_1m, p.nh_3m, p.nl_3m, p.nh_6m, p.nl_6m, p.nh_52w, p.nl_52w,
           p.stage_breakout, p.stage_uptrend, p.stage_pullback, p.stage_sideways,
           p.stage_downtrend, p.breadth_label, p.regime_score, p.regime_label,
           CASE WHEN p.trade_date = l.dt THEN p.regime_json END AS regime_json,
           CASE WHEN p.trade_date = l.dt THEN p.cap_breakdown_json END AS cap_breakdown_json,
           CASE WHEN p.trade_date = l.dt THEN p.sector_breadth_json END AS sector_breadth_json,
           p.formula_version
    FROM picked p
    JOIN latest l ON TRUE
    ORDER BY p.trade_date DESC
    `,
    [limit],
  );
  rows.reverse(); // chronological ascending
  return rows;
}

/* ---------------------------------------------------------------------------------------
 * Broker-API Intraday Breadth (intraday_v1.0) — one aggregate row per 5-minute slot.
 * Optional dataset: reads gracefully return `available: false` if the additive table is missing.
 * ------------------------------------------------------------------------------------- */

export interface IntradayBreadthRow {
  snapshot_id: number;
  trade_date: string;
  /** IST wall-clock slot `HH:MM` (09:15 … 15:30). */
  time_ist: string;
  /** IST wall-clock slot `YYYY-MM-DD HH:MM`. */
  snapshot_at_ist: string;
  /** IST time of the newest broker quote inside the sample, if reported. */
  quote_time_ist: string | null;
  universe: string;
  total_stocks: number;
  covered_stocks: number;
  ranged_stocks: number;
  no_range_stocks: number;
  advances: number;
  declines: number;
  unchanged: number;
  near_high: number;
  near_low: number;
  mid_range: number;
  pct_near_high: number | null;
  pct_near_low: number | null;
  pct_advancing: number | null;
  avg_range_pos: number | null;
  avg_change_pct: number | null;
  formula_version: string;
}

export interface IntradayBreadthPayload {
  /** false when `intraday_breadth_snapshots` has not been created yet (additive migration pending). */
  available: boolean;
  /** Latest session that has at least one stored sample. */
  tradeDate: string | null;
  /** Samples of that session in chronological order (09:15 → 15:30 IST). */
  rows: IntradayBreadthRow[];
  latest: IntradayBreadthRow | null;
}

const INTRADAY_SELECT = `
  SELECT snapshot_id::int AS snapshot_id,
         trade_date::text AS trade_date,
         to_char(snapshot_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS snapshot_at_ist,
         to_char(snapshot_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS time_ist,
         to_char(quote_ts AT TIME ZONE 'Asia/Kolkata', 'HH24:MI:SS') AS quote_time_ist,
         universe, total_stocks, covered_stocks, ranged_stocks, no_range_stocks,
         advances, declines, unchanged, near_high, near_low, mid_range,
         pct_near_high::float8 AS pct_near_high,
         pct_near_low::float8 AS pct_near_low,
         pct_advancing::float8 AS pct_advancing,
         avg_range_pos::float8 AS avg_range_pos,
         avg_change_pct::float8 AS avg_change_pct,
         formula_version
  FROM intraday_breadth_snapshots
`;

function isUndefinedTable(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "42P01";
}

async function getIntradayBreadthImpl(tradeDate?: string | null): Promise<IntradayBreadthPayload> {
  const empty: IntradayBreadthPayload = { available: true, tradeDate: null, rows: [], latest: null };
  try {
    let day: string | null = null;
    if (tradeDate && /^\d{4}-\d{2}-\d{2}$/.test(tradeDate)) {
      day = tradeDate;
    } else {
      const latestRows = await query<{ trade_date: string | null }>(
        `SELECT MAX(trade_date)::text AS trade_date
           FROM intraday_breadth_snapshots
          WHERE universe = 'NSE_MAIN'`,
      );
      day = latestRows[0]?.trade_date ?? null;
    }
    if (!day) return empty;
    const rows = await query<IntradayBreadthRow>(
      `${INTRADAY_SELECT}
        WHERE universe = 'NSE_MAIN' AND trade_date = $1::date
        ORDER BY snapshot_at ASC, snapshot_id ASC`,
      [day],
    );
    return {
      available: true,
      tradeDate: day,
      rows,
      latest: rows.length > 0 ? rows[rows.length - 1] : null,
    };
  } catch (err) {
    if (isUndefinedTable(err)) {
      return { available: false, tradeDate: null, rows: [], latest: null };
    }
    throw err;
  }
}

async function getDashboardSectorMoversImpl(): Promise<
  Array<{ name: string; close: number; pct_change: number | null; pe_ratio: number | null; trade_date: string }>
> {
  const rows = await query<{
    name: string;
    close: number;
    pct_change: number | null;
    pe_ratio: number | null;
    trade_date: string;
  }>(`
    WITH latest AS (SELECT MAX(trade_date) AS dt FROM index_daily)
    SELECT i.name, d.close, d.pct_change, d.pe_ratio, d.trade_date::text AS trade_date
    FROM index_daily d
    JOIN indices i ON i.index_id = d.index_id
    JOIN latest l ON d.trade_date = l.dt
    WHERE i.category = 'SECTORAL'
    ORDER BY d.pct_change DESC NULLS LAST
    LIMIT 18
  `);
  return rows;
}

/**
 * Full-table row counts + DB size for Data Health. These are shared,
 * non-personal numbers that only move on ingest, so they are cached;
 * personal counts (watchlists/journal/presets) are read live below.
 */
async function getDataHealthTableStatsImpl() {
  const [statsRows, sizeRows] = await Promise.all([
    query<Record<string, string>>(`
      SELECT
        (SELECT COUNT(*) FROM stocks)::text AS stocks,
        (SELECT COUNT(*) FROM daily_prices)::text AS daily_prices,
        (SELECT COUNT(*) FROM index_daily)::text AS index_daily,
        (SELECT COUNT(*) FROM stock_indicators_daily)::text AS stock_indicators_daily,
        (SELECT COUNT(*) FROM market_breadth_daily)::text AS market_breadth_daily,
        (SELECT COUNT(*) FROM sector_metrics_daily)::text AS sector_metrics_daily,
        (SELECT COUNT(*) FROM index_rrg_daily)::text AS index_rrg_daily,
        (SELECT COUNT(*) FROM financial_results)::text AS financial_results,
        (SELECT COUNT(*) FROM corporate_events)::text AS corporate_events,
        (SELECT COUNT(*) FROM sector_fundamentals_quarterly)::text AS sector_fundamentals_quarterly,
        (SELECT COUNT(*) FROM institutional_flows_daily)::text AS institutional_flows_daily,
        (SELECT COUNT(*) FROM fpi_sector_flows)::text AS fpi_sector_flows,
        (SELECT COUNT(*) FROM fpi_sector_backtest)::text AS fpi_sector_backtest
    `),
    query<{ db_bytes: string }>(`SELECT pg_database_size(current_database())::text AS db_bytes`).catch(() => []),
  ]);
  const row = statsRows[0] ?? {};
  const n = (k: string) => Number(row[k] ?? 0);
  const counts = {
    stocks: n("stocks"),
    daily_prices: n("daily_prices"),
    index_daily: n("index_daily"),
    stock_indicators_daily: n("stock_indicators_daily"),
    market_breadth_daily: n("market_breadth_daily"),
    sector_metrics_daily: n("sector_metrics_daily"),
    index_rrg_daily: n("index_rrg_daily"),
    financial_results: n("financial_results"),
    corporate_events: n("corporate_events"),
    sector_fundamentals_quarterly: n("sector_fundamentals_quarterly"),
    institutional_flows_daily: n("institutional_flows_daily"),
    fpi_sector_flows: n("fpi_sector_flows"),
    fpi_sector_backtest: n("fpi_sector_backtest"),
  };
  const dbBytes = sizeRows[0]?.db_bytes ? Number(sizeRows[0].db_bytes) : null;
  return {
    counts,
    db_size_mb: dbBytes !== null ? Number((dbBytes / (1024 * 1024)).toFixed(1)) : null,
  };
}
const getDataHealthTableStats = cachedRead("getDataHealthTableStats", 300, getDataHealthTableStatsImpl);

export interface DataHealthAnomalyRow {
  action_id: number;
  symbol: string;
  company_name: string;
  ex_date: string;
  action_type: string;
  observed_jump_pct: number | null;
  notes: string | null;
  is_active: boolean;
  series: string;
  is_etf_or_reit: boolean;
}

const ANOMALY_ACTIVE_SQL = `s.is_active AND NOT s.is_etf_or_reit AND s.series IN ('EQ', 'BE', 'BZ')`;

function anomalyQuery(active: boolean, limit: number) {
  return query<DataHealthAnomalyRow & { total_count: string }>(`
    SELECT c.action_id, s.symbol, s.company_name, c.ex_date::text AS ex_date,
           c.action_type, c.observed_jump_pct::float8 AS observed_jump_pct,
           left(c.notes, 300) AS notes,
           s.is_active, s.series, s.is_etf_or_reit,
           COUNT(*) OVER ()::text AS total_count
    FROM corporate_actions c
    JOIN stocks s ON s.stock_id = c.stock_id
    WHERE c.verified = false AND ${active ? ANOMALY_ACTIVE_SQL : `NOT (${ANOMALY_ACTIVE_SQL})`}
    ORDER BY c.ex_date DESC, s.symbol ASC
    LIMIT ${limit}
  `);
}

export interface DataHealthRunRow {
  run_id: number;
  job_name: string;
  target_date: string | null;
  started_at: string;
  finished_at: string | null;
  status: string;
  rows_in: number;
  rows_upserted: number;
  rows_rejected: number;
  duration_ms: number | null;
  error_message: string | null;
  source_name: string | null;
}

export interface DataHealthExceptionRow {
  run_id: number;
  job_name: string;
  target_date: string | null;
  started_at: string;
  status: string;
  rows_in: number;
  rows_upserted: number;
  error_message: string | null;
  source_name: string | null;
}

/** Last 50 ingestion runs (detail table, lazy-loaded by the Data Health page). */
export function getDataHealthRuns() {
  return query<DataHealthRunRow>(`
      SELECT r.run_id, r.job_name, r.target_date::text AS target_date,
             to_char(r.started_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') AS started_at,
             to_char(r.finished_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') AS finished_at,
             r.status, r.rows_in, r.rows_upserted, r.rows_rejected,
             r.duration_ms, left(r.error_message, 300) AS error_message, s.name AS source_name
      FROM ingestion_runs r
      LEFT JOIN data_sources s ON s.source_id = r.source_id
      ORDER BY r.started_at DESC, r.run_id DESC
      LIMIT 50
    `);
}

/** Runs needing attention (detail table, lazy-loaded by the Data Health page). */
export function getDataHealthExceptions() {
  return query<DataHealthExceptionRow>(`
      SELECT r.run_id, r.job_name, r.target_date::text AS target_date,
             to_char(r.started_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') AS started_at,
             r.status, r.rows_in, r.rows_upserted,
             CASE WHEN length(r.error_message) > 2000
                  THEN left(r.error_message, 2000) || ' … [truncated]'
                  ELSE r.error_message END AS error_message,
             s.name AS source_name
      FROM ingestion_runs r
      LEFT JOIN data_sources s ON s.source_id = r.source_id
      WHERE r.status NOT IN ('SUCCESS', 'ALREADY_PRESENT', 'SKIPPED_HOLIDAY')
      ORDER BY r.started_at DESC, r.run_id DESC
      LIMIT 50
    `);
}

/**
 * Anomaly detail rows (lazy-loaded): exact counts via window function, but
 * only the most recent rows are rendered (500 full rows dominated page HTML).
 */
export async function getDataHealthAnomalies() {
  const [activeRows, inactiveRows] = await Promise.all([
    anomalyQuery(true, 100),
    anomalyQuery(false, 50),
  ]);
  const active = Number(activeRows[0]?.total_count ?? 0);
  const inactive = Number(inactiveRows[0]?.total_count ?? 0);
  return {
    activeRows: activeRows.map(({ total_count: _t, ...row }) => row),
    inactiveRows: inactiveRows.map(({ total_count: _t, ...row }) => row),
    counts: { total: active + inactive, active, inactive },
  };
}

/**
 * Counts the Data Health summary strip / panel badges need, without shipping
 * the detail tables in the initial HTML (they lazy-load via /api/data-health).
 * `exceptionsShown` preserves the previous badge semantics (rows listed, ≤50).
 */
async function getDataHealthSummaryCounts() {
  const [anomalyRows, runRows] = await Promise.all([
    query<{ active: string; inactive: string }>(`
      SELECT
        COUNT(*) FILTER (WHERE ${ANOMALY_ACTIVE_SQL})::text AS active,
        COUNT(*) FILTER (WHERE NOT (${ANOMALY_ACTIVE_SQL}))::text AS inactive
      FROM corporate_actions c
      JOIN stocks s ON s.stock_id = c.stock_id
      WHERE c.verified = false
    `),
    query<{ exceptions: string; failed_recent: string; runs_listed: string }>(`
      SELECT
        (SELECT COUNT(*) FROM ingestion_runs
          WHERE status NOT IN ('SUCCESS', 'ALREADY_PRESENT', 'SKIPPED_HOLIDAY'))::text AS exceptions,
        COUNT(*) FILTER (WHERE status IN ('FAILED', 'PARTIAL'))::text AS failed_recent,
        COUNT(*)::text AS runs_listed
      FROM (SELECT status FROM ingestion_runs ORDER BY started_at DESC, run_id DESC LIMIT 50) recent
    `),
  ]);
  const active = Number(anomalyRows[0]?.active ?? 0);
  const inactive = Number(anomalyRows[0]?.inactive ?? 0);
  const exceptionsTotal = Number(runRows[0]?.exceptions ?? 0);
  return {
    anomalyCounts: { total: active + inactive, active, inactive },
    exceptionsShown: Math.min(exceptionsTotal, 50),
    failedRuns: Number(runRows[0]?.failed_recent ?? 0),
    runsListed: Number(runRows[0]?.runs_listed ?? 0),
  };
}

export async function getDataHealthPayload(opts?: { includeDetailTables?: boolean }) {
  const includeDetailTables = opts?.includeDetailTables ?? true;
  const db = configuredDbStatus();
  const emptyCounts = { total: 0, active: 0, inactive: 0 };
  const emptySummary = {
    anomalyCounts: emptyCounts,
    exceptionsShown: 0,
    failedRuns: 0,
    runsListed: 0,
  };
  if (!db.connected) {
    return {
      db, freshness: [], runs: [], anomalies: [], anomalyCounts: emptyCounts,
      stats: null, exceptions: [], summary: emptySummary,
    };
  }

  const data = await Promise.all([
    getFreshnessMap().then((m) => Object.values(m)),
    includeDetailTables ? getDataHealthRuns() : Promise.resolve([] as DataHealthRunRow[]),
    includeDetailTables
      ? getDataHealthAnomalies()
      : Promise.resolve({
          activeRows: [] as DataHealthAnomalyRow[],
          inactiveRows: [] as DataHealthAnomalyRow[],
          counts: emptyCounts,
        }),
    includeDetailTables ? getDataHealthExceptions() : Promise.resolve([] as DataHealthExceptionRow[]),
    getDataHealthTableStats(),
    // Personal counts stay live (never cached), combined into one query.
    // Phase 8 optional tables: to_regclass guards keep this working before
    // the additive migration (`null` renders as "—", never a fabricated 0).
    query<{ watchlists: string; journal_entries: string; screener_presets: string | null; intraday: string | null }>(`
      SELECT
        (SELECT COUNT(*) FROM watchlists)::text AS watchlists,
        (SELECT COUNT(*) FROM journal_entries)::text AS journal_entries,
        CASE WHEN to_regclass('public.screener_presets') IS NULL THEN NULL
             ELSE (SELECT COUNT(*) FROM screener_presets)::text END AS screener_presets,
        CASE WHEN to_regclass('public.intraday_breadth_snapshots') IS NULL THEN NULL
             ELSE (SELECT COUNT(*) FROM intraday_breadth_snapshots)::text END AS intraday
    `),
    includeDetailTables ? Promise.resolve(null) : getDataHealthSummaryCounts(),
  ]).then(
    (v) => ({ ok: true as const, v }),
    (err: unknown) => ({ ok: false as const, err: err instanceof Error ? err : new Error(String(err)) }),
  );
  if (!data.ok) {
    return {
      db: { configured: true, connected: false, error: data.err.message },
      freshness: [],
      runs: [],
      anomalies: [],
      anomalyCounts: emptyCounts,
      stats: null,
      exceptions: [],
      summary: emptySummary,
    };
  }
  const [freshness, runs, anomalyDetail, exceptions, tableStats, personalRows, summaryCounts] = data.v;

  const anomalies = [...anomalyDetail.activeRows, ...anomalyDetail.inactiveRows];
  const summary = summaryCounts ?? {
    anomalyCounts: anomalyDetail.counts,
    exceptionsShown: exceptions.length,
    failedRuns: runs.filter((r) => r.status === "FAILED" || r.status === "PARTIAL").length,
    runsListed: runs.length,
  };

  const personal = personalRows[0];
  const stats = {
    ...tableStats.counts,
    watchlists: Number(personal?.watchlists ?? 0),
    journal_entries: Number(personal?.journal_entries ?? 0),
    screener_presets: personal?.screener_presets == null ? null : Number(personal.screener_presets),
    intraday_breadth_snapshots: personal?.intraday == null ? null : Number(personal.intraday),
    db_size_mb: tableStats.db_size_mb,
    neon_free_limit_mb: 1024,
  };

  return {
    db, freshness, runs, anomalies,
    anomalyCounts: summary.anomalyCounts, stats, exceptions, summary,
  };
}

// ============================================================================
// Phase 2 — Sector Intelligence (sector_v1.0)
// ============================================================================

export interface SectorOverviewRow {
  sector_id: number;
  code: string;
  name: string;
  rank_pos: number | null;
  rank_change_15d: number | null;
  rs: number | null;
  rs_ratio: number | null;
  rs_momentum: number | null;
  quadrant: string | null;
  ret_1d: number | null;
  ret_4w: number | null;
  pct_above_50dma: number | null;
  advances: number | null;
  declines: number | null;
  unchanged: number | null;
  eligible_50dma: number | null;
  members: number | null;
  strongest_symbol: string | null;
  strongest_ret_1d: number | null;
  linked_index_symbol: string | null;
  linked_index_name: string | null;
}

export interface SectorBenchmarkSnapshot {
  symbol: string;
  name: string;
  trade_date: string;
  first_date: string;
  rows: SectorOverviewRow[];
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function intOrNull(v: unknown): number | null {
  const n = numOrNull(v);
  return n === null ? null : Math.round(n);
}

/** Latest daily sector snapshot for every benchmark (22 sectors × 5 benchmarks). */
async function getSectorsOverviewImpl(): Promise<SectorBenchmarkSnapshot[]> {
  const rows = await query<{
    sector_id: number;
    code: string;
    name: string;
    benchmark_symbol: string;
    benchmark_name: string;
    trade_date: string;
    first_date: string;
    rs: number | null;
    rs_ratio: number | null;
    rs_momentum: number | null;
    quadrant: string | null;
    rank_pos: number | null;
    rank_change_15d: number | null;
    ret_1d: number | null;
    ret_4w: number | null;
    pct_above_50dma: number | null;
    advances: number | null;
    declines: number | null;
    unchanged: number | null;
    eligible_50dma: number | null;
    members: number | null;
    strongest_symbol: string | null;
    strongest_ret_1d: number | null;
    linked_index_symbol: string | null;
    linked_index_name: string | null;
  }>(`
    WITH latest AS (
      SELECT m.benchmark_index_id, MAX(m.trade_date) AS trade_date
      FROM sector_metrics_daily m
      WHERE m.timeframe = 'daily' AND m.rs_ratio IS NOT NULL
      GROUP BY m.benchmark_index_id
    ),
    bounds AS (
      SELECT MIN(trade_date)::text AS first_date
      FROM sector_metrics_daily
      WHERE timeframe = 'daily'
    )
    SELECT s.sector_id, s.code, s.name,
           b.symbol AS benchmark_symbol, b.name AS benchmark_name,
           m.trade_date::text AS trade_date, bounds.first_date,
           m.rs, m.rs_ratio, m.rs_momentum, m.quadrant, m.rank_pos, m.rank_change_15d,
           m.ret_1d, m.ret_4w, m.pct_above_50dma, m.advances, m.declines, m.unchanged,
           m.eligible_50dma, m.members, m.strongest_symbol, m.strongest_ret_1d,
           li.symbol AS linked_index_symbol, li.name AS linked_index_name
    FROM sector_metrics_daily m
    JOIN latest l ON l.benchmark_index_id = m.benchmark_index_id AND l.trade_date = m.trade_date
    JOIN sectors s ON s.sector_id = m.sector_id
    JOIN indices b ON b.index_id = m.benchmark_index_id
    CROSS JOIN bounds
    LEFT JOIN indices li ON li.index_id = s.linked_index_id
    WHERE m.timeframe = 'daily'
    ORDER BY s.name ASC
  `);

  const bySymbol = new Map<string, SectorBenchmarkSnapshot>();
  for (const r of rows) {
    let snap = bySymbol.get(r.benchmark_symbol);
    if (!snap) {
      snap = {
        symbol: r.benchmark_symbol,
        name: r.benchmark_name,
        trade_date: r.trade_date,
        first_date: r.first_date,
        rows: [],
      };
      bySymbol.set(r.benchmark_symbol, snap);
    }
    snap.rows.push({
      sector_id: r.sector_id,
      code: r.code,
      name: r.name,
      rank_pos: intOrNull(r.rank_pos),
      rank_change_15d: intOrNull(r.rank_change_15d),
      rs: numOrNull(r.rs),
      rs_ratio: numOrNull(r.rs_ratio),
      rs_momentum: numOrNull(r.rs_momentum),
      quadrant: r.quadrant,
      ret_1d: numOrNull(r.ret_1d),
      ret_4w: numOrNull(r.ret_4w),
      pct_above_50dma: numOrNull(r.pct_above_50dma),
      advances: intOrNull(r.advances),
      declines: intOrNull(r.declines),
      unchanged: intOrNull(r.unchanged),
      eligible_50dma: intOrNull(r.eligible_50dma),
      members: intOrNull(r.members),
      strongest_symbol: r.strongest_symbol,
      strongest_ret_1d: numOrNull(r.strongest_ret_1d),
      linked_index_symbol: r.linked_index_symbol,
      linked_index_name: r.linked_index_name,
    });
  }

  return RRG_BENCHMARK_SYMBOLS.map((s) => bySymbol.get(s)).filter(
    (s): s is SectorBenchmarkSnapshot => Boolean(s && s.rows.length > 0),
  );
}

export interface RrgQueryParams {
  mode: RrgMode;
  benchmark: string;
  timeframe: RrgTimeframe;
  days?: number;
}

interface RrgRawRow {
  entity_id: number;
  code: string;
  label: string;
  category: string;
  note: string | null;
  trade_date: string;
  rs: number | null;
  rs_ratio: number | null;
  rs_momentum: number | null;
  quadrant: string | null;
}

/** RRG approximation trails for official sectoral/broad indices or stock-sector composites. */
async function getSectorRrgImpl(params: RrgQueryParams): Promise<SectorRrgPayload> {
  const mode = params.mode;
  const benchmark = params.benchmark;
  const timeframe = params.timeframe;
  const empty: SectorRrgPayload = {
    mode,
    benchmark,
    benchmarkName: benchmark,
    timeframe,
    dates: [],
    entities: [],
  };
  if (!isRrgMode(mode) || !isRrgBenchmark(benchmark) || !isRrgTimeframe(timeframe)) return empty;

  const days = clamp(Math.round(params.days ?? rrgDaysFor(timeframe)), 10, timeframe === "daily" ? 260 : 90);

  const benchRows = await query<{ name: string }>(
    `SELECT name FROM indices WHERE symbol = $1 LIMIT 1`,
    [benchmark],
  );
  const benchmarkName = benchRows[0]?.name ?? benchmark;

  let rows: RrgRawRow[];
  if (mode === "stock_sectors") {
    rows = await query<RrgRawRow>(
      `
      WITH picked AS (
        SELECT m.sector_id, m.trade_date, m.rs, m.rs_ratio, m.rs_momentum, m.quadrant, m.rank_pos,
               ROW_NUMBER() OVER (PARTITION BY m.sector_id ORDER BY m.trade_date DESC) AS rn
        FROM sector_metrics_daily m
        JOIN indices b ON b.index_id = m.benchmark_index_id
        WHERE b.symbol = $1 AND m.timeframe = $2
      )
      SELECT p.sector_id AS entity_id, s.code, s.name AS label, 'STOCK_SECTOR'::text AS category,
             li.symbol AS note, p.trade_date::text AS trade_date,
             p.rs, p.rs_ratio, p.rs_momentum, p.quadrant
      FROM picked p
      JOIN sectors s ON s.sector_id = p.sector_id
      LEFT JOIN indices li ON li.index_id = s.linked_index_id
      WHERE p.rn <= $3
      ORDER BY s.name ASC, p.trade_date ASC
      `,
      [benchmark, timeframe, days],
    );
  } else {
    const category = mode === "sector_indices" ? "SECTORAL" : "BROAD";
    rows = await query<RrgRawRow>(
      `
      WITH picked AS (
        SELECT r.index_id, r.trade_date, r.rs, r.rs_ratio, r.rs_momentum, r.quadrant,
               ROW_NUMBER() OVER (PARTITION BY r.index_id ORDER BY r.trade_date DESC) AS rn
        FROM index_rrg_daily r
        JOIN indices i ON i.index_id = r.index_id
        JOIN indices b ON b.index_id = r.benchmark_index_id
        WHERE b.symbol = $1 AND r.timeframe = $2 AND i.category = $3 AND i.symbol <> 'INDIA_VIX'
      )
      SELECT p.index_id AS entity_id, i.symbol AS code, i.name AS label, i.category,
             NULL::text AS note, p.trade_date::text AS trade_date,
             p.rs, p.rs_ratio, p.rs_momentum, p.quadrant
      FROM picked p
      JOIN indices i ON i.index_id = p.index_id
      WHERE p.rn <= $4
      ORDER BY i.name ASC, p.trade_date ASC
      `,
      [benchmark, timeframe, category, days],
    );
  }

  if (rows.length === 0) return { ...empty, benchmarkName };

  const dateSet = new Set<string>();
  for (const r of rows) dateSet.add(r.trade_date);
  const dates = Array.from(dateSet).sort();
  const dateIdx = new Map<string, number>();
  dates.forEach((d, i) => dateIdx.set(d, i));

  const grouped = new Map<
    string,
    { meta: Omit<RrgEntity, "trail" | "firstIdx">; trail: Array<RrgPoint | null> }
  >();
  const prefix = mode === "stock_sectors" ? "sec" : "idx";

  for (const r of rows) {
    const id = `${prefix}-${r.entity_id}`;
    let entry = grouped.get(id);
    if (!entry) {
      entry = {
        meta: {
          id,
          code: r.code,
          label: r.label,
          note: r.note,
          category: r.category,
        },
        trail: new Array<RrgPoint | null>(dates.length).fill(null),
      };
      grouped.set(id, entry);
    }
    const idx = dateIdx.get(r.trade_date);
    if (idx === undefined) continue;
    const ratio = numOrNull(r.rs_ratio);
    const momentum = numOrNull(r.rs_momentum);
    entry.trail[idx] =
      ratio !== null && momentum !== null
        ? { r: Number(ratio.toFixed(4)), m: Number(momentum.toFixed(4)), q: r.quadrant }
        : null;
  }

  const entities: RrgEntity[] = Array.from(grouped.values()).map(({ meta, trail }) => ({
    ...meta,
    trail,
    firstIdx: trail.findIndex((p) => p !== null),
  }));

  return { mode, benchmark, benchmarkName, timeframe, dates, entities };
}

export interface IndexValuationRow {
  symbol: string;
  name: string;
  category: string;
  level_date: string;
  close: number;
  pct_change: number | null;
  valuation_date: string | null;
  pe_ratio: number | null;
  pb_ratio: number | null;
  div_yield: number | null;
  sessions: number;
  first_date: string;
  ret_1y: number | null;
  ret_3y: number | null;
  ret_5y: number | null;
}

export interface IndicesValuationPayload {
  levelDate: string | null;
  valuationDate: string | null;
  historySince: string | null;
  valuationSessions: number;
  counts: {
    total: number;
    withValuation: number;
    ret1y: number;
    ret3y: number;
    ret5y: number;
    byCategory: Record<string, number>;
  };
  rows: IndexValuationRow[];
}

const DAY_MS = 86_400_000;

function daysBetween(laterIso: string, earlierIso: string): number {
  return Math.round(
    (Date.parse(`${laterIso}T00:00:00Z`) - Date.parse(`${earlierIso}T00:00:00Z`)) / DAY_MS,
  );
}

/**
 * Price return between the latest close and a reference close, only when the reference sits
 * inside the tolerance band around the target horizon. 3Y/5Y are annualised (CAGR).
 */
function horizonReturn(
  latestClose: number,
  refClose: number | null,
  rangeDays: number | null,
  lo: number,
  hi: number,
  annualize: boolean,
): number | null {
  if (refClose === null || refClose <= 0 || latestClose <= 0) return null;
  if (rangeDays === null || rangeDays < lo || rangeDays > hi) return null;
  const ratio = latestClose / refClose;
  if (!Number.isFinite(ratio)) return null;
  if (!annualize) return Number(((ratio - 1) * 100).toFixed(2));
  const years = rangeDays / 365.25;
  return Number(((Math.pow(ratio, 1 / years) - 1) * 100).toFixed(2));
}

/**
 * Latest NSE/Nifty Indices level + valuation snapshot for every tracked index (India VIX
 * excluded) with Calculated 1Y return and 3Y/5Y CAGR where enough price history exists.
 */
async function getIndicesValuationImpl(): Promise<IndicesValuationPayload> {
  const raw = await query<{
    symbol: string;
    name: string;
    category: string;
    level_date: string;
    close: number;
    pct_change: number | null;
    valuation_date: string | null;
    pe_ratio: number | null;
    pb_ratio: number | null;
    div_yield: number | null;
    sessions: number;
    first_date: string;
    close_1y: number | null;
    date_1y: string | null;
    close_3y: number | null;
    date_3y: string | null;
    close_5y: number | null;
    date_5y: string | null;
    valuation_sessions: number;
  }>(`
    WITH lvl AS (
      SELECT DISTINCT ON (index_id)
             index_id, trade_date, close, pct_change
      FROM index_daily
      ORDER BY index_id, trade_date DESC
    ),
    val AS (
      SELECT DISTINCT ON (index_id)
             index_id, trade_date AS valuation_date, pe_ratio, pb_ratio, div_yield
      FROM index_daily
      WHERE pe_ratio IS NOT NULL OR pb_ratio IS NOT NULL OR div_yield IS NOT NULL
      ORDER BY index_id, trade_date DESC
    ),
    hist AS (
      SELECT index_id, COUNT(*)::int AS sessions, MIN(trade_date) AS first_date
      FROM index_daily
      GROUP BY index_id
    )
    SELECT i.symbol, i.name, i.category,
           l.trade_date::text AS level_date, l.close, l.pct_change,
           v.valuation_date::text AS valuation_date, v.pe_ratio, v.pb_ratio, v.div_yield,
           h.sessions, h.first_date::text AS first_date,
           c1.close AS close_1y, c1.trade_date::text AS date_1y,
           c3.close AS close_3y, c3.trade_date::text AS date_3y,
           c5.close AS close_5y, c5.trade_date::text AS date_5y,
           vs.valuation_sessions
    FROM indices i
    JOIN lvl l ON l.index_id = i.index_id
    LEFT JOIN val v ON v.index_id = i.index_id
    JOIN hist h ON h.index_id = i.index_id
    CROSS JOIN (
      SELECT COUNT(DISTINCT trade_date)::int AS valuation_sessions
      FROM index_daily
      WHERE pe_ratio IS NOT NULL OR pb_ratio IS NOT NULL OR div_yield IS NOT NULL
    ) vs
    LEFT JOIN LATERAL (
      SELECT d.close, d.trade_date
      FROM index_daily d
      WHERE d.index_id = i.index_id
        AND d.trade_date <= (l.trade_date - INTERVAL '1 year')::date
      ORDER BY d.trade_date DESC
      LIMIT 1
    ) c1 ON TRUE
    LEFT JOIN LATERAL (
      SELECT d.close, d.trade_date
      FROM index_daily d
      WHERE d.index_id = i.index_id
        AND d.trade_date <= (l.trade_date - INTERVAL '3 years')::date
      ORDER BY d.trade_date DESC
      LIMIT 1
    ) c3 ON TRUE
    LEFT JOIN LATERAL (
      SELECT d.close, d.trade_date
      FROM index_daily d
      WHERE d.index_id = i.index_id
        AND d.trade_date <= (l.trade_date - INTERVAL '5 years')::date
      ORDER BY d.trade_date DESC
      LIMIT 1
    ) c5 ON TRUE
    WHERE i.symbol <> 'INDIA_VIX'
    ORDER BY CASE i.category
               WHEN 'BROAD' THEN 1 WHEN 'SECTORAL' THEN 2 WHEN 'THEMATIC' THEN 3
               WHEN 'STRATEGY' THEN 4 ELSE 5
             END,
             LOWER(i.name) ASC,
             i.name ASC
  `);

  const rows: IndexValuationRow[] = raw.map((r) => {
    const close = num(r.close);
    const d1 = r.date_1y ? daysBetween(r.level_date, r.date_1y) : null;
    const d3 = r.date_3y ? daysBetween(r.level_date, r.date_3y) : null;
    const d5 = r.date_5y ? daysBetween(r.level_date, r.date_5y) : null;
    return {
      symbol: r.symbol,
      name: r.name,
      category: r.category,
      level_date: r.level_date,
      close,
      pct_change: numOrNull(r.pct_change),
      valuation_date: r.valuation_date,
      pe_ratio: numOrNull(r.pe_ratio),
      pb_ratio: numOrNull(r.pb_ratio),
      div_yield: numOrNull(r.div_yield),
      sessions: num(r.sessions),
      first_date: r.first_date,
      ret_1y: horizonReturn(close, numOrNull(r.close_1y), d1, 345, 385, false),
      ret_3y: horizonReturn(close, numOrNull(r.close_3y), d3, 1050, 1140, true),
      ret_5y: horizonReturn(close, numOrNull(r.close_5y), d5, 1765, 1885, true),
    };
  });

  const byCategory: Record<string, number> = {};
  for (const r of rows) byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
  const valuationDates = rows.map((r) => r.valuation_date).filter((d): d is string => Boolean(d));
  const levelDates = rows.map((r) => r.level_date).filter(Boolean);
  const firstDates = rows.map((r) => r.first_date).filter(Boolean);

  return {
    levelDate: levelDates.length ? levelDates.reduce((a, b) => (a > b ? a : b)) : null,
    valuationDate: valuationDates.length ? valuationDates.reduce((a, b) => (a > b ? a : b)) : null,
    historySince: firstDates.length ? firstDates.reduce((a, b) => (a < b ? a : b)) : null,
    valuationSessions: raw.length > 0 ? num(raw[0].valuation_sessions) : 0,
    counts: {
      total: rows.length,
      withValuation: rows.filter(
        (r) => r.pe_ratio !== null || r.pb_ratio !== null || r.div_yield !== null,
      ).length,
      ret1y: rows.filter((r) => r.ret_1y !== null).length,
      ret3y: rows.filter((r) => r.ret_3y !== null).length,
      ret5y: rows.filter((r) => r.ret_5y !== null).length,
      byCategory,
    },
    rows,
  };
}

// Cached read models (see lib/cache.ts). Personal data is never cached.
export const getBenchmarkCards = cachedRead("getBenchmarkCards", 300, getBenchmarkCardsImpl);
export const getFreshnessMap = cachedRead("getFreshnessMap", 60, getFreshnessMapImpl);
export const getDataSources = cachedRead("getDataSources", 300, getDataSourcesImpl);
export const suggestStocks = cachedRead("suggestStocks", 300, suggestStocksImpl);
export const getBreadthHistory = cachedRead("getBreadthHistory", 300, getBreadthHistoryImpl);
export const getIntradayBreadth = cachedRead("getIntradayBreadth", 60, getIntradayBreadthImpl);
export const getDashboardSectorMovers = cachedRead("getDashboardSectorMovers", 300, getDashboardSectorMoversImpl);
export const getSectorsOverview = cachedRead("getSectorsOverview", 300, getSectorsOverviewImpl);
export const getSectorRrg = cachedRead("getSectorRrg", 300, getSectorRrgImpl);
export const getIndicesValuation = cachedRead("getIndicesValuation", 300, getIndicesValuationImpl);
