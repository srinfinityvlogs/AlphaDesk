/**
 * Phase 3 Stock Intelligence — server-side data access & screening engine.
 * Never import this file from a client component (it imports ./db).
 */

import { query } from "./db";
import { cachedRead } from "./cache";
import { getFreshnessMap, getStockSnapshot, type FreshnessRow, type StockSnapshot } from "./queries";
import {
  SCREENER_PRESETS,
  applyCustomFilters,
  countActiveFilters,
  customFiltersToQuery,
  describeCustomFilters,
  getPresets,
  parsePresetIds,
  screenerCsv,
  sortScreenerRows,
  type CustomFilters,
  type ScreenerMeta,
  type ScreenerResultRow,
  type ScreenerUniverseRow,
} from "./stocks";

/* ---------------------------------------------------------------------------------------
 * Universe + sparklines
 * ------------------------------------------------------------------------------------- */

const UNIVERSE_SELECT = `
  SELECT s.stock_id,
         s.symbol,
         s.company_name,
         s.sector_id,
         sec.name AS sector_name,
         NULLIF(s.amfi_category, '') AS cap_tier,
         to_char(s.listing_date, 'YYYY-MM-DD') AS listing_date,
         i.trade_date::text AS trade_date,
         dp.close::float8 AS close,
         dp.low::float8 AS low,
         dp.high::float8 AS high,
         dp.volume::float8 AS volume,
         i.adj_close::float8 AS adj_close,
         dp.adj_factor::float8 AS adj_factor,
         i.ret_1d::float8 AS ret_1d,
         i.ret_1w::float8 AS ret_1w,
         i.ret_1m::float8 AS ret_1m,
         i.ret_3m::float8 AS ret_3m,
         i.ret_6m::float8 AS ret_6m,
         i.ret_12m::float8 AS ret_12m,
         i.ret_10d::float8 AS ret_10d,
         i.sma_20::float8 AS sma_20,
         i.sma_50::float8 AS sma_50,
         i.sma_200::float8 AS sma_200,
         i.ema_10::float8 AS ema_10,
         i.ema_20::float8 AS ema_20,
         i.rsi_14::float8 AS rsi_14,
         i.rs_rank::float8 AS rs_rank,
         i.at20_cr::float8 AS at20_cr,
         i.vol_ratio_20::float8 AS vol_ratio_20,
         i.pct_from_52wh::float8 AS pct_from_52wh,
         i.pct_from_ath::float8 AS pct_from_ath,
         i.gap_pct::float8 AS gap_pct,
         i.is_nh_3m,
         i.is_nh_52w,
         i.range_10d_pct::float8 AS range_10d_pct,
         i.range_30d_pct::float8 AS range_30d_pct,
         i.range_60d_pct::float8 AS range_60d_pct,
         i.stage,
         i.setup_flags,
         i.weekly_setup_flags,
         i.is_weekly_inside
  FROM stock_indicators_daily i
  JOIN stocks s ON s.stock_id = i.stock_id
  LEFT JOIN sectors sec ON sec.sector_id = s.sector_id
  JOIN daily_prices dp ON dp.stock_id = i.stock_id AND dp.trade_date = i.trade_date
  WHERE i.trade_date = COALESCE($3::date, (SELECT MAX(trade_date) FROM stock_indicators_daily))
    AND s.is_active
    AND NOT s.is_etf_or_reit
    AND s.series = ANY($2::text[])
    AND i.at20_cr >= $1::float8
  ORDER BY i.rs_rank DESC NULLS LAST, i.at20_cr DESC NULLS LAST, s.symbol ASC
`;

const MAINBOARD_SERIES = ["EQ", "BE", "BZ"];

function cleanFlags(v: unknown): string[] | null {
  if (Array.isArray(v)) return v.length ? v.map(String) : null;
  if (typeof v === "string") {
    try {
      const parsed = JSON.parse(v);
      return Array.isArray(parsed) && parsed.length ? parsed.map(String) : null;
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeUniverseRow(r: Record<string, unknown>): ScreenerUniverseRow {
  const numOrNull = (v: unknown): number | null => {
    if (v === null || v === undefined) return null;
    const x = Number(v);
    return Number.isFinite(x) ? x : null;
  };
  return {
    stock_id: Number(r.stock_id),
    symbol: String(r.symbol),
    company_name: String(r.company_name ?? ""),
    sector_id: r.sector_id === null || r.sector_id === undefined ? null : Number(r.sector_id),
    sector_name: (r.sector_name as string | null) ?? null,
    cap_tier: (r.cap_tier as string | null) ?? null,
    listing_date: (r.listing_date as string | null) ?? null,
    trade_date: String(r.trade_date),
    close: Number(r.close),
    low: Number(r.low),
    high: Number(r.high),
    volume: Number(r.volume),
    adj_close: Number(r.adj_close),
    adj_factor: Number(r.adj_factor ?? 1),
    ret_1d: numOrNull(r.ret_1d),
    ret_1w: numOrNull(r.ret_1w),
    ret_1m: numOrNull(r.ret_1m),
    ret_3m: numOrNull(r.ret_3m),
    ret_6m: numOrNull(r.ret_6m),
    ret_12m: numOrNull(r.ret_12m),
    ret_10d: numOrNull(r.ret_10d),
    sma_20: numOrNull(r.sma_20),
    sma_50: numOrNull(r.sma_50),
    sma_200: numOrNull(r.sma_200),
    ema_10: numOrNull(r.ema_10),
    ema_20: numOrNull(r.ema_20),
    rsi_14: numOrNull(r.rsi_14),
    rs_rank: numOrNull(r.rs_rank),
    at20_cr: numOrNull(r.at20_cr),
    vol_ratio_20: numOrNull(r.vol_ratio_20),
    pct_from_52wh: numOrNull(r.pct_from_52wh),
    pct_from_ath: numOrNull(r.pct_from_ath),
    gap_pct: numOrNull(r.gap_pct),
    is_nh_3m: r.is_nh_3m === null || r.is_nh_3m === undefined ? null : Boolean(r.is_nh_3m),
    is_nh_52w: r.is_nh_52w === null || r.is_nh_52w === undefined ? null : Boolean(r.is_nh_52w),
    range_10d_pct: numOrNull(r.range_10d_pct),
    range_30d_pct: numOrNull(r.range_30d_pct),
    range_60d_pct: numOrNull(r.range_60d_pct),
    stage: (r.stage as string | null) ?? null,
    setup_flags: cleanFlags(r.setup_flags),
    weekly_setup_flags: cleanFlags(r.weekly_setup_flags),
    is_weekly_inside: r.is_weekly_inside === null || r.is_weekly_inside === undefined ? null : Boolean(r.is_weekly_inside),
  };
}

async function getScreenerUniverseImpl(
  minAt20: number,
  asOf: string | null = null,
): Promise<ScreenerUniverseRow[]> {
  const rows = await query<Record<string, unknown>>(UNIVERSE_SELECT, [minAt20, MAINBOARD_SERIES, asOf]);
  return rows.map(normalizeUniverseRow);
}

/**
 * Resolve a requested as-of date to an actual indicator session: exact match,
 * else the latest session on/before it (holiday/weekend snap). Returns the
 * resolved date plus the overall latest/earliest sessions for the picker.
 */
async function resolveAsOfImpl(requested: string | null): Promise<{
  resolved: string | null;
  latest: string | null;
  earliest: string | null;
  snapped: boolean;
}> {
  const rows = await query<{ resolved: string | null; latest: string | null; earliest: string | null }>(
    `
    SELECT (SELECT MAX(trade_date)::text FROM stock_indicators_daily
             WHERE $1::date IS NULL OR trade_date <= $1::date) AS resolved,
           (SELECT MAX(trade_date)::text FROM stock_indicators_daily) AS latest,
           (SELECT MIN(trade_date)::text FROM stock_indicators_daily) AS earliest
    `,
    [requested],
  );
  const r = rows[0];
  const resolved = r?.resolved ?? null;
  return {
    resolved,
    latest: r?.latest ?? null,
    earliest: r?.earliest ?? null,
    snapped: Boolean(requested && resolved && resolved !== requested),
  };
}
export const resolveAsOf = cachedRead("resolveAsOf", 300, resolveAsOfImpl);

/** 10/20-session base high/low (raw-price terms) for swing pivot/stop framing. */
async function getBaseLevelsImpl(
  stockIds: number[],
  asOf: string | null,
): Promise<Record<number, { high10: number; low10: number; high20: number; low20: number }>> {
  if (stockIds.length === 0) return {};
  const rows = await query<Record<string, unknown>>(
    `
    WITH ranked AS (
      SELECT dp.stock_id, dp.high, dp.low, dp.adj_factor,
             ROW_NUMBER() OVER (PARTITION BY dp.stock_id ORDER BY dp.trade_date DESC) AS rn
      FROM daily_prices dp
      WHERE dp.stock_id = ANY($1::int[])
        AND dp.trade_date <= COALESCE($2::date, (SELECT MAX(trade_date) FROM daily_prices))
    ),
    cur AS (SELECT stock_id, adj_factor FROM ranked WHERE rn = 1)
    SELECT r.stock_id,
           (MAX(r.high * COALESCE(r.adj_factor,1)) FILTER (WHERE r.rn <= 10)
             / NULLIF(MAX(c.adj_factor),0))::float8 AS high10,
           (MIN(r.low * COALESCE(r.adj_factor,1)) FILTER (WHERE r.rn <= 10)
             / NULLIF(MAX(c.adj_factor),0))::float8 AS low10,
           (MAX(r.high * COALESCE(r.adj_factor,1)) FILTER (WHERE r.rn <= 20)
             / NULLIF(MAX(c.adj_factor),0))::float8 AS high20,
           (MIN(r.low * COALESCE(r.adj_factor,1)) FILTER (WHERE r.rn <= 20)
             / NULLIF(MAX(c.adj_factor),0))::float8 AS low20
    FROM ranked r JOIN cur c ON c.stock_id = r.stock_id
    WHERE r.rn <= 20
    GROUP BY r.stock_id
    `,
    [stockIds, asOf],
  );
  const out: Record<number, { high10: number; low10: number; high20: number; low20: number }> = {};
  for (const r of rows) {
    out[Number(r.stock_id)] = {
      high10: Number(r.high10), low10: Number(r.low10),
      high20: Number(r.high20), low20: Number(r.low20),
    };
  }
  return out;
}
const getBaseLevels = cachedRead("getBaseLevels", 300, getBaseLevelsImpl);

async function getScreenerMetaImpl(asOf: string | null = null): Promise<ScreenerMeta> {
  const rows = await query<{
    trade_date: string | null;
    liquid_count: number;
    liquid_5cr_count: number;
    total_priced: number;
    cap_mapped: number;
  }>(
    `
    WITH latest AS (SELECT MAX(trade_date) AS d FROM stock_indicators_daily
                     WHERE $1::date IS NULL OR trade_date <= $1::date)
    SELECT (SELECT d::text FROM latest) AS trade_date,
           COUNT(*) FILTER (WHERE i.at20_cr >= 1)::int AS liquid_count,
           COUNT(*) FILTER (WHERE i.at20_cr >= 5)::int AS liquid_5cr_count,
           COUNT(*)::int AS total_priced,
           COUNT(*) FILTER (WHERE NULLIF(s.amfi_category, '') IS NOT NULL)::int AS cap_mapped
    FROM stock_indicators_daily i
    JOIN stocks s ON s.stock_id = i.stock_id
    WHERE i.trade_date = (SELECT d FROM latest)
    UNION ALL
    SELECT NULL, 0, 0, 0, 0 WHERE NOT EXISTS (SELECT 1 FROM stock_indicators_daily)
    `,
    [asOf],
  );
  const r = rows[0];
  return {
    trade_date: r.trade_date ?? null,
    liquid_count: Number(r?.liquid_count ?? 0),
    liquid_5cr_count: Number(r?.liquid_5cr_count ?? 0),
    scanned_count: Number(r?.total_priced ?? 0),
    total_active: Number(r?.total_priced ?? 0),
    cap_mapped: Number(r?.cap_mapped ?? 0),
  };
}

async function getSparklinesImpl(
  stockIds: number[],
  sessions = 60,
  asOf: string | null = null,
): Promise<Record<number, number[]>> {
  if (stockIds.length === 0) return {};
  const rows = await query<{ stock_id: number; c: number }>(
    `
    WITH dates AS (
      SELECT DISTINCT trade_date FROM stock_indicators_daily
      WHERE $3::date IS NULL OR trade_date <= $3::date
      ORDER BY trade_date DESC LIMIT $1
    )
    SELECT i.stock_id, i.adj_close::float8 AS c
    FROM stock_indicators_daily i
    JOIN dates d ON d.trade_date = i.trade_date
    WHERE i.stock_id = ANY($2::int[])
    ORDER BY i.stock_id ASC, i.trade_date ASC
    `,
    [sessions, stockIds, asOf],
  );
  const out: Record<number, number[]> = {};
  for (const r of rows) {
    const id = Number(r.stock_id);
    (out[id] ??= []).push(Math.round(Number(r.c) * 100) / 100);
  }
  return out;
}

async function getScreenerSectorsImpl(): Promise<Array<{ sector_id: number; name: string; code: string }>> {
  return query<{ sector_id: number; name: string; code: string }>(
    `SELECT sector_id, name, code FROM sectors ORDER BY display_order ASC, name ASC`,
  );
}

/* ---------------------------------------------------------------------------------------
 * Screeners payload
 * ------------------------------------------------------------------------------------- */

export interface ScreenersPayload {
  view: "presets" | "custom";
  meta: ScreenerMeta;
  tradeDate: string | null;
  rows: ScreenerResultRow[];
  totalMatches: number;
  shown: number;
  truncated: boolean;
  rowCap: number;
  showAll: boolean;
  selectedPresets: string[];
  presetCounts: Record<string, number>;
  filters: CustomFilters;
  activeFilterCount: number;
  describedFilters: Array<{ label: string; value: string }>;
  sectors: Array<{ sector_id: number; name: string }>;
  freshStatus: string | null;
  computedAt: string | null;
  csvHref?: string;
  asOf: string | null; // resolved session actually screened
  requestedDate: string | null;
  latestDate: string | null;
  earliestDate: string | null;
  asOfSnapped: boolean; // requested date was not a session; snapped to prior session
}

const ROW_CAP = 100;

function freshnessStatus(fresh: Record<string, FreshnessRow>, key: string): string | null {
  return fresh[key]?.status ?? null;
}

function istComputedAt(): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
}

async function attachSparklines(
  rows: ScreenerUniverseRow[],
  matched: Map<number, string[]>,
  asOf: string | null = null,
): Promise<ScreenerResultRow[]> {
  const spark = await getSparklines(rows.map((r) => r.stock_id), 60, asOf);
  // Slim to the fields the results table + CSV use, rounded to display
  // precision (full float8 values were most of the /screeners payload).
  const r2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
  return rows.map((r) => ({
    stock_id: r.stock_id,
    symbol: r.symbol,
    company_name: r.company_name,
    sector_name: r.sector_name,
    cap_tier: r.cap_tier,
    trade_date: r.trade_date,
    close: Math.round(r.close * 100) / 100,
    ret_1d: r2(r.ret_1d),
    ret_1w: r2(r.ret_1w),
    ret_1m: r2(r.ret_1m),
    ret_3m: r2(r.ret_3m),
    rsi_14: r2(r.rsi_14),
    rs_rank: r2(r.rs_rank),
    at20_cr: r2(r.at20_cr),
    vol_ratio_20: r2(r.vol_ratio_20),
    pct_from_52wh: r2(r.pct_from_52wh),
    pct_from_ath: r2(r.pct_from_ath),
    stage: r.stage,
    setup_flags: r.setup_flags,
    weekly_setup_flags: r.weekly_setup_flags,
    is_weekly_inside: r.is_weekly_inside,
    // Downsample 60 closes to ~31 points (every 2nd + latest): the sparkline
    // is 66-190px wide, so alternate sessions are invisible, but the array
    // was a large slice of the serialized row payload.
    sparkline: (spark[r.stock_id] ?? []).filter(
      (_, i, a) => i % 2 === 0 || i === a.length - 1,
    ),
    matched_presets: matched.get(r.stock_id) ?? [],
  }));
}

export async function runScreeners(opts: {
  view: "presets" | "custom";
  presetIds?: string[];
  filters?: CustomFilters;
  showAll?: boolean;
  cap?: number;
  asOf?: string | null; // validated YYYY-MM-DD or null for latest
}): Promise<ScreenersPayload> {
  const asOfInfo = await resolveAsOf(opts.asOf ?? null);
  const asOf = asOfInfo.resolved;
  const cap = opts.cap ?? ROW_CAP;
  const showAll = Boolean(opts.showAll);
  // Fetch the universe once, at the lowest turnover floor this view needs.
  // Presets use the at20 >= 1 universe; a custom screen with a lower (or no)
  // floor needs the wider universe, and previously fetched both.
  const filters = opts.filters ?? ({} as CustomFilters);
  const floor =
    opts.view === "custom" && filters.minAt20 !== null && filters.minAt20 !== undefined
      ? Math.max(0, filters.minAt20)
      : opts.view === "custom"
        ? 0
        : 1;
  const [universe, meta, fresh, sectors] = await Promise.all([
    getScreenerUniverse(Math.min(1, floor), asOf),
    getScreenerMeta(asOf),
    getFreshnessMap(),
    getScreenerSectors(),
  ]);

  if (opts.view === "presets") {
    const selected = parsePresetIds((opts.presetIds ?? []).join(","));
    const activePresets = getPresets(selected);
    const presetCounts: Record<string, number> = {};
    for (const p of SCREENER_PRESETS) {
      let c = 0;
      for (const r of universe) if (p.test(r)) c += 1;
      presetCounts[p.id] = c;
    }
    const matched = new Map<number, string[]>();
    const hits: ScreenerUniverseRow[] = [];
    if (activePresets.length > 0) {
      for (const r of universe) {
        const labels = activePresets.filter((p) => p.test(r)).map((p) => p.label);
        if (labels.length > 0) {
          matched.set(r.stock_id, labels);
          hits.push(r);
        }
      }
    }
    const sorted = sortScreenerRows(hits);
    const sliced = showAll ? sorted : sorted.slice(0, cap);
    const rows = await attachSparklines(sliced, matched, asOf);
    return {
      view: "presets",
      meta,
      tradeDate: meta.trade_date,
      rows,
      totalMatches: sorted.length,
      shown: rows.length,
      truncated: rows.length < sorted.length,
      rowCap: cap,
      showAll,
      selectedPresets: selected,
      presetCounts,
      filters: {
        rsMin: null,
        near52w: null,
        nearAth: null,
        sectorId: null,
        size: null,
        minAt20: null,
        minVolume: null,
        stage: null,
        rsiMin: null,
        rsiMax: null,
      },
      activeFilterCount: activePresets.length,
      describedFilters: activePresets.map((p) => ({ label: p.label, value: p.group })),
      sectors: sectors.map((s) => ({ sector_id: s.sector_id, name: s.name })),
      freshStatus: freshnessStatus(fresh, "daily_prices"),
      computedAt: istComputedAt(),
      asOf,
      requestedDate: opts.asOf ?? null,
      latestDate: asOfInfo.latest,
      earliestDate: asOfInfo.earliest,
      asOfSnapped: asOfInfo.snapped,
    };
  }

  // Custom mode: the universe above was already fetched at this floor.
  const matchedRows = applyCustomFilters(universe, filters);
  const sorted = sortScreenerRows(matchedRows);
  const sliced = showAll ? sorted : sorted.slice(0, cap);
  const rows = await attachSparklines(sliced, new Map(), asOf);
  return {
    view: "custom",
    meta,
    tradeDate: meta.trade_date,
    rows,
    totalMatches: sorted.length,
    shown: rows.length,
    truncated: rows.length < sorted.length,
    rowCap: cap,
    showAll,
    selectedPresets: [],
    presetCounts: {},
    filters,
    activeFilterCount: countActiveFilters(filters),
    describedFilters: describeCustomFilters(filters, sectors),
    sectors: sectors.map((s) => ({ sector_id: s.sector_id, name: s.name })),
    freshStatus: freshnessStatus(fresh, "daily_prices"),
    computedAt: istComputedAt(),
    asOf,
    requestedDate: opts.asOf ?? null,
    latestDate: asOfInfo.latest,
    earliestDate: asOfInfo.earliest,
    asOfSnapped: asOfInfo.snapped,
  };
}

export function screenersCsv(rows: ScreenerResultRow[], tradeDate: string | null): string {
  return screenerCsv(rows, tradeDate);
}

export function filtersQuery(f: CustomFilters): string {
  return customFiltersToQuery(f);
}

/* ---------------------------------------------------------------------------------------
 * Swing setup scanner (ind_v1.1)
 * ------------------------------------------------------------------------------------- */

export type SwingTimeframe = "daily" | "weekly";
export const WEEKLY_INSIDE_SETUP = "Weekly inside bar";

export interface SwingRow {
  stock_id: number;
  symbol: string;
  company_name: string;
  sector_name: string | null;
  close: number;
  ret_1d: number | null;
  ret_1w: number | null;
  rs_rank: number | null;
  rsi_14: number | null;
  vol_ratio_20: number | null;
  at20_cr: number | null;
  pct_from_52wh: number | null;
  range_10d_pct: number | null;
  stage: string | null;
  setups: string[]; // engine flags for the timeframe + derived classifications
  weekly_setups: string[];
  is_weekly_inside: boolean;
  pivot: number | null; // 20-session base high (raw-price terms)
  stop: number | null; // base low (10-session for pullbacks, else 20-session)
  risk_pct: number | null; // (pivot - stop) / pivot * 100
  dist_to_pivot_pct: number | null; // (pivot - close) / close * 100
}

export interface SwingPayload {
  timeframe: SwingTimeframe;
  tradeDate: string | null;
  asOf: string | null;
  requestedDate: string | null;
  latestDate: string | null;
  earliestDate: string | null;
  asOfSnapped: boolean;
  liquidCount: number;
  flaggedCount: number;
  totalFlaggedUnfiltered: number;
  setupCounts: Array<{ name: string; count: number }>;
  setupFilter: string | null;
  rows: SwingRow[];
  freshStatus: string | null;
  computedAt: string | null;
}

const r2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);

/**
 * Derived swing classifications (8AM-style) from stored indicators.
 * Engine setup_flags (ind_v1.1) remain the base layer; these add the
 * VCP/contraction, DMA-pullback and pivot framings on top.
 */
function derivedSwingSetups(r: ScreenerUniverseRow): string[] {
  const out: string[] = [];
  const trend =
    r.sma_50 !== null && r.sma_200 !== null && r.adj_close > r.sma_50 && r.sma_50 > r.sma_200;
  const r10 = r.range_10d_pct, r30 = r.range_30d_pct, r60 = r.range_60d_pct;
  if (
    trend && r10 !== null && r30 !== null && r60 !== null &&
    r10 <= 8 && r10 <= 0.6 * r30 && r30 <= 0.85 * r60 &&
    (r.pct_from_52wh ?? -999) >= -15 &&
    (r.vol_ratio_20 === null || r.vol_ratio_20 <= 1.0)
  ) out.push("VCP / tight base");
  const tagsDma = (dma: number | null) =>
    dma !== null && r.low <= dma * 1.01 && r.adj_close >= dma * 0.985;
  if (
    r.sma_50 !== null && r.sma_200 !== null && r.sma_50 > r.sma_200 &&
    r.adj_close > r.sma_200 && (r.pct_from_52wh ?? -999) >= -20 &&
    (tagsDma(r.sma_20) || tagsDma(r.sma_50))
  ) out.push("Pullback 20/50 DMA");
  if (
    (r.setup_flags ?? []).includes("Breakout") ||
    ((r.pct_from_52wh ?? -999) >= -3 && r10 !== null && r10 <= 8 && trend)
  ) out.push("Pivot / breakout");
  return out;
}

export async function runSwingScan(
  timeframe: SwingTimeframe,
  setupFilter: string | null,
  requestedAsOf: string | null = null,
): Promise<SwingPayload> {
  const asOfInfo = await resolveAsOf(requestedAsOf);
  const asOf = asOfInfo.resolved;
  const [universe, fresh] = await Promise.all([getScreenerUniverse(5, asOf), getFreshnessMap()]);
  const setupCounts = new Map<string, number>();
  const flagged: Array<{ row: SwingRow; pullback: boolean }> = [];
  let insideCount = 0;

  for (const r of universe) {
    const daily = r.setup_flags ?? [];
    const weekly = r.weekly_setup_flags ?? [];
    const inside = r.is_weekly_inside === true;
    const derived = derivedSwingSetups(r);
    const sourceSetups = timeframe === "daily" ? daily : weekly;
    const setups = [...new Set([...sourceSetups, ...derived])];
    if (timeframe === "weekly" && inside) insideCount += 1;
    for (const s of setups) setupCounts.set(s, (setupCounts.get(s) ?? 0) + 1);

    const qualifies = setups.length > 0 || (timeframe === "weekly" && inside);
    if (!qualifies) continue;
    flagged.push({
      pullback: setups.some((s) => s.startsWith("Pullback")),
      row: {
        stock_id: r.stock_id,
        symbol: r.symbol,
        company_name: r.company_name,
        sector_name: r.sector_name,
        close: r2(r.close) ?? r.close,
        ret_1d: r2(r.ret_1d),
        ret_1w: r2(r.ret_1w),
        rs_rank: r2(r.rs_rank),
        rsi_14: r2(r.rsi_14),
        vol_ratio_20: r2(r.vol_ratio_20),
        at20_cr: r2(r.at20_cr),
        pct_from_52wh: r2(r.pct_from_52wh),
        range_10d_pct: r2(r.range_10d_pct),
        stage: r.stage,
        setups,
        weekly_setups: weekly,
        is_weekly_inside: inside,
        pivot: null, stop: null, risk_pct: null, dist_to_pivot_pct: null,
      },
    });
  }

  const setupNames = Array.from(setupCounts.keys()).concat(
    timeframe === "weekly" && insideCount > 0 ? [WEEKLY_INSIDE_SETUP] : [],
  );
  const orderedCounts = setupNames
    .map((name) => ({
      name,
      count: name === WEEKLY_INSIDE_SETUP ? insideCount : (setupCounts.get(name) ?? 0),
    }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count);

  const filter = setupFilter && setupFilter.trim() ? setupFilter.trim() : null;
  const filtered = filter
    ? flagged.filter((f) =>
        filter === WEEKLY_INSIDE_SETUP && timeframe === "weekly"
          ? f.row.is_weekly_inside
          : f.row.setups.includes(filter),
      )
    : flagged;

  // Pivot/stop framing from the 10/20-session base (adjusted, in raw terms).
  const levels = await getBaseLevels(filtered.map((f) => f.row.stock_id), asOf);
  const rows = filtered.map(({ row, pullback }) => {
    const lv = levels[row.stock_id];
    if (lv && lv.high20 > 0) {
      row.pivot = r2(lv.high20);
      row.stop = r2(pullback ? lv.low10 : lv.low20);
      if (row.pivot && row.stop && row.pivot > row.stop)
        row.risk_pct = r2(((row.pivot - row.stop) / row.pivot) * 100);
      if (row.pivot && row.close > 0)
        row.dist_to_pivot_pct = r2(((row.pivot - row.close) / row.close) * 100);
    }
    return row;
  });
  rows.sort(
    (a, b) =>
      (b.rs_rank ?? -1) - (a.rs_rank ?? -1) ||
      (b.at20_cr ?? -1) - (a.at20_cr ?? -1) ||
      a.symbol.localeCompare(b.symbol),
  );

  return {
    timeframe,
    tradeDate: universe[0]?.trade_date ?? asOf,
    asOf,
    requestedDate: requestedAsOf,
    latestDate: asOfInfo.latest,
    earliestDate: asOfInfo.earliest,
    asOfSnapped: asOfInfo.snapped,
    liquidCount: universe.length,
    flaggedCount: rows.length,
    totalFlaggedUnfiltered: flagged.length,
    setupCounts: orderedCounts,
    setupFilter: filter,
    rows,
    freshStatus: freshnessStatus(fresh, "daily_prices"),
    computedAt: istComputedAt(),
  };
}

/* ---------------------------------------------------------------------------------------
 * Earnings
 * ------------------------------------------------------------------------------------- */

export interface EarningsQuarterOption {
  period_end: string;
  fy_label: string;
  companies: number;
  with_filed_at: number;
}

export interface UpcomingEarningRow {
  symbol: string;
  company_name: string;
  sector_name: string | null;
  event_date: string;
  title: string | null;
}

export interface EarningsResultRow {
  stock_id: number;
  symbol: string;
  company_name: string;
  sector_name: string | null;
  period_end: string;
  basis: string;
  source_code: string | null;
  source_name: string | null;
  revenue_cr: number | null;
  sales_yoy_pct: number | null;
  opm_pct: number | null;
  net_profit_cr: number | null;
  profit_yoy_pct: number | null;
  profit_turn_flag: string | null;
  eps: number | null;
  filed_at_ist: string | null;
  filed_date: string | null;
  post_move_pct: number | null;
}

export type EarningsSort = "profit" | "sales" | "move" | "revenue" | "name";

export interface EarningsPayload {
  quarters: EarningsQuarterOption[];
  selected: string | null;
  fyLabel: string | null;
  rows: EarningsResultRow[];
  totalRows: number; // after verdict filter
  totalQuarterRows: number; // before verdict filter
  truncated: boolean;
  showAll: boolean;
  rowCap: number;
  sort: EarningsSort;
  verdict: string | null;
  verdictCounts: Record<string, number>;
  noVerdictCount: number;
  upcoming: UpcomingEarningRow[];
  upcomingTotal: number;
  today: string;
  freshness: {
    financial_results: FreshnessRow | null;
    corporate_events: FreshnessRow | null;
    equity_master: FreshnessRow | null;
  };
  computedAt: string;
}

export function todayIst(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

const EARNINGS_SORT_KEYS: EarningsSort[] = ["profit", "sales", "move", "revenue", "name"];

export function parseEarningsSort(v: string | null | undefined): EarningsSort {
  return (EARNINGS_SORT_KEYS as string[]).includes(v ?? "") ? (v as EarningsSort) : "profit";
}

function nullsLastDesc(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

async function getEarningsDataImpl(params: {
  q?: string | null;
  sort?: string | null;
  verdict?: string | null;
  showAll?: boolean;
  cap?: number;
}): Promise<EarningsPayload> {
  const cap = params.cap ?? 120;
  const showAll = Boolean(params.showAll);
  const sort = parseEarningsSort(params.sort);
  const verdictFilter = params.verdict && params.verdict.trim() ? params.verdict.trim() : null;
  const today = todayIst();

  const [quartersRaw, fresh] = await Promise.all([
    query<{ period_end: string; fy_label: string; companies: number; with_filed_at: number }>(
      `
      SELECT period_end::text AS period_end,
             MAX(fy_label) AS fy_label,
             COUNT(DISTINCT stock_id)::int AS companies,
             COUNT(DISTINCT stock_id) FILTER (WHERE filed_at IS NOT NULL)::int AS with_filed_at
      FROM financial_results
      GROUP BY period_end
      ORDER BY period_end DESC
      LIMIT 16
      `,
    ),
    getFreshnessMap(),
  ]);

  const quarters: EarningsQuarterOption[] = quartersRaw.map((q) => ({
    period_end: q.period_end,
    fy_label: q.fy_label,
    companies: Number(q.companies),
    with_filed_at: Number(q.with_filed_at),
  }));

  const requested = params.q && quarters.some((q) => q.period_end === params.q) ? params.q : null;
  const selected = requested ?? quarters[0]?.period_end ?? null;
  const fyLabel = quarters.find((q) => q.period_end === selected)?.fy_label ?? null;

  let upcoming: UpcomingEarningRow[] = [];
  let upcomingTotal = 0;
  try {
    const upRows = await query<UpcomingEarningRow>(
      `
      SELECT s.symbol, s.company_name, sec.name AS sector_name, e.event_date::text AS event_date, e.title
      FROM corporate_events e
      JOIN stocks s ON s.stock_id = e.stock_id
      LEFT JOIN sectors sec ON sec.sector_id = s.sector_id
      WHERE e.event_type = 'EARNINGS' AND e.event_date >= $1::date
      ORDER BY e.event_date ASC, s.symbol ASC
      LIMIT 200
      `,
      [today],
    );
    upcomingTotal = upRows.length;
    upcoming = upRows.slice(0, 36);
  } catch {
    upcoming = [];
    upcomingTotal = 0;
  }

  let resultRows: EarningsResultRow[] = [];
  if (selected) {
    const raw = await query<Record<string, unknown>>(
      `
      SELECT DISTINCT ON (f.stock_id)
             f.stock_id, s.symbol, s.company_name, sec.name AS sector_name,
             f.period_end::text AS period_end, f.basis,
             ds.code AS source_code, ds.name AS source_name,
             f.revenue_cr::float8 AS revenue_cr, f.sales_yoy_pct::float8 AS sales_yoy_pct,
             f.opm_pct::float8 AS opm_pct,
             f.net_profit_cr::float8 AS net_profit_cr, f.profit_yoy_pct::float8 AS profit_yoy_pct,
             f.profit_turn_flag, f.eps::float8 AS eps,
             to_char(f.filed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS filed_at_ist,
             f.filed_date::text AS filed_date, f.post_move_pct::float8 AS post_move_pct
      FROM financial_results f
      JOIN stocks s ON s.stock_id = f.stock_id
      LEFT JOIN sectors sec ON sec.sector_id = s.sector_id
      LEFT JOIN data_sources ds ON ds.source_id = f.source_id
      WHERE f.period_end = $1::date
      ORDER BY f.stock_id,
               CASE WHEN f.basis = 'CONSOLIDATED' THEN 0 ELSE 1 END,
               f.filed_at DESC NULLS LAST
      `,
      [selected],
    );
    resultRows = raw.map((r) => ({
      stock_id: Number(r.stock_id),
      symbol: String(r.symbol),
      company_name: String(r.company_name ?? ""),
      sector_name: (r.sector_name as string | null) ?? null,
      period_end: String(r.period_end),
      basis: String(r.basis ?? ""),
      source_code: (r.source_code as string | null) ?? null,
      source_name: (r.source_name as string | null) ?? null,
      revenue_cr: r.revenue_cr === null || r.revenue_cr === undefined ? null : Math.round(Number(r.revenue_cr) * 100) / 100,
      sales_yoy_pct: r.sales_yoy_pct === null || r.sales_yoy_pct === undefined ? null : Math.round(Number(r.sales_yoy_pct) * 100) / 100,
      opm_pct: r.opm_pct === null || r.opm_pct === undefined ? null : Math.round(Number(r.opm_pct) * 100) / 100,
      net_profit_cr: r.net_profit_cr === null || r.net_profit_cr === undefined ? null : Math.round(Number(r.net_profit_cr) * 100) / 100,
      profit_yoy_pct: r.profit_yoy_pct === null || r.profit_yoy_pct === undefined ? null : Math.round(Number(r.profit_yoy_pct) * 100) / 100,
      profit_turn_flag: (r.profit_turn_flag as string | null) ?? null,
      eps: r.eps === null || r.eps === undefined ? null : Math.round(Number(r.eps) * 100) / 100,
      filed_at_ist: (r.filed_at_ist as string | null) ?? null,
      filed_date: (r.filed_date as string | null) ?? null,
      post_move_pct: r.post_move_pct === null || r.post_move_pct === undefined ? null : Math.round(Number(r.post_move_pct) * 100) / 100,
    }));
  }

  // Verdicts (server-safe recomputation identical to the client-safe helper in lib/stocks.ts)
  const verdictCounts: Record<string, number> = {};
  let noVerdictCount = 0;
  const withVerdict = resultRows.map((r) => {
    let v: string | null = null;
    if (r.net_profit_cr !== null && r.net_profit_cr < 0) v = "Loss";
    else if (r.profit_turn_flag === "TURNAROUND") v = "Turnaround";
    else if (r.net_profit_cr !== null && r.profit_yoy_pct !== null) {
      v = r.profit_yoy_pct >= 20 ? "Strong" : r.profit_yoy_pct >= 0 ? "Steady" : "Weak";
    }
    if (v) verdictCounts[v] = (verdictCounts[v] ?? 0) + 1;
    else noVerdictCount += 1;
    return { r, v };
  });

  const totalQuarterRows = resultRows.length;
  const filtered = verdictFilter ? withVerdict.filter((x) => x.v === verdictFilter) : withVerdict;
  const sorted = [...filtered].sort((x, y) => {
    const a = x.r;
    const b = y.r;
    switch (sort) {
      case "sales":
        return nullsLastDesc(a.sales_yoy_pct, b.sales_yoy_pct) || a.symbol.localeCompare(b.symbol);
      case "move":
        return nullsLastDesc(a.post_move_pct, b.post_move_pct) || a.symbol.localeCompare(b.symbol);
      case "revenue":
        return nullsLastDesc(a.revenue_cr, b.revenue_cr) || a.symbol.localeCompare(b.symbol);
      case "name":
        return a.symbol.localeCompare(b.symbol);
      case "profit":
      default:
        return (
          nullsLastDesc(a.profit_yoy_pct, b.profit_yoy_pct) ||
          nullsLastDesc(a.net_profit_cr, b.net_profit_cr) ||
          a.symbol.localeCompare(b.symbol)
        );
    }
  });
  const sliced = (showAll ? sorted : sorted.slice(0, cap)).map((x) => x.r);

  return {
    quarters,
    selected,
    fyLabel,
    rows: sliced,
    totalRows: sorted.length,
    totalQuarterRows,
    truncated: sliced.length < sorted.length,
    showAll,
    rowCap: cap,
    sort,
    verdict: verdictFilter,
    verdictCounts,
    noVerdictCount,
    upcoming,
    upcomingTotal,
    today,
    freshness: {
      financial_results: fresh.financial_results ?? null,
      corporate_events: fresh.corporate_events ?? null,
      equity_master: fresh.equity_master ?? null,
    },
    computedAt: istComputedAt(),
  };
}

/* ---------------------------------------------------------------------------------------
 * Stock detail
 * ------------------------------------------------------------------------------------- */

export interface StockOhlcBar {
  d: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface StockPeerRow {
  symbol: string;
  company_name: string;
  close: number;
  ret_1d: number | null;
  ret_1m: number | null;
  ret_3m: number | null;
  ret_12m: number | null;
  rs_rank: number | null;
  rsi_14: number | null;
  pct_from_52wh: number | null;
  stage: string | null;
  /** AMFI cap tier (Large/Mid/Small/Micro) — stored size proxy; no market-cap feed is stored. */
  cap_tier: string | null;
  /** 20-session average turnover, ₹ cr — liquidity/size context. */
  at20_cr: number | null;
  /** Close ÷ TTM EPS from stored quarterly results; null when EPS history is incomplete/non-positive. */
  pe_ttm: number | null;
  opm_pct: number | null;
  sales_yoy_pct: number | null;
  profit_yoy_pct: number | null;
}

export interface StockFinancialRow {
  period_end: string;
  fy_label: string;
  basis: string;
  revenue_cr: number | null;
  sales_yoy_pct: number | null;
  opm_pct: number | null;
  net_profit_cr: number | null;
  profit_yoy_pct: number | null;
  profit_turn_flag: string | null;
  eps: number | null;
  filed_at_ist: string | null;
  filed_date: string | null;
  post_move_pct: number | null;
  source_code: string | null;
}

export interface SectorContextRow {
  name: string;
  code: string;
  trade_date: string;
  rs: number | null;
  rs_ratio: number | null;
  rs_momentum: number | null;
  quadrant: string | null;
  rank_pos: number | null;
  members: number | null;
  ret_1d: number | null;
  ret_4w: number | null;
  pct_above_50dma: number | null;
  advances: number | null;
  declines: number | null;
}

export interface ShareholdingRow {
  period_end: string;
  promoter_pct: number | null;
  fii_pct: number | null;
  dii_pct: number | null;
  government_pct: number | null;
  public_pct: number | null;
  pledge_pct: number | null;
}

export interface StockDetailPayload {
  snapshot: StockSnapshot;
  bars: StockOhlcBar[];
  barsSince: string | null;
  barsSessions: number;
  raw_close: number | null;
  adj_close: number | null;
  peers: StockPeerRow[];
  shareholding: ShareholdingRow[];
  financials: StockFinancialRow[];
  financialsTotal: number;
  sector: SectorContextRow | null;
  computedAt: string;
}

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

export async function getStockDetail(symbol: string): Promise<StockDetailPayload | null> {
  const snapshot = await getStockSnapshot(symbol);
  if (!snapshot) return null;

  const sid = snapshot.stock_id;

  const [barRows, peerRows, finRows, sectorRows, shpRows] = await Promise.all([
    query<StockOhlcBar>(
      `
      WITH latest AS (SELECT MAX(trade_date) AS d FROM daily_prices WHERE stock_id = $1)
      SELECT dp.trade_date::text AS d,
             (dp.open * COALESCE(dp.adj_factor, 1))::float8 AS o,
             (dp.high * COALESCE(dp.adj_factor, 1))::float8 AS h,
             (dp.low * COALESCE(dp.adj_factor, 1))::float8 AS l,
             (dp.close * COALESCE(dp.adj_factor, 1))::float8 AS c,
             dp.volume::float8 AS v
      FROM daily_prices dp
      CROSS JOIN latest
      WHERE dp.stock_id = $1
        AND dp.trade_date > latest.d - INTERVAL '1200 days'
      ORDER BY dp.trade_date ASC
      `,
      [sid],
    ),
    snapshot.sector_id
      ? query<StockPeerRow>(
          `
          WITH latest AS (SELECT MAX(trade_date) AS d FROM stock_indicators_daily),
          peers AS (
            SELECT s.stock_id, s.symbol, s.company_name,
                   NULLIF(s.amfi_category, '') AS cap_tier,
                   dp.close::float8 AS close,
                   i.ret_1d::float8 AS ret_1d, i.ret_1m::float8 AS ret_1m,
                   i.ret_3m::float8 AS ret_3m, i.ret_12m::float8 AS ret_12m,
                   i.rs_rank::float8 AS rs_rank, i.rsi_14::float8 AS rsi_14,
                   i.pct_from_52wh::float8 AS pct_from_52wh, i.stage,
                   i.at20_cr::float8 AS at20_cr
            FROM stocks s
            JOIN stock_indicators_daily i ON i.stock_id = s.stock_id AND i.trade_date = (SELECT d FROM latest)
            JOIN daily_prices dp ON dp.stock_id = s.stock_id AND dp.trade_date = i.trade_date
            WHERE s.sector_id = $1 AND s.stock_id <> $2
              AND s.is_active AND NOT s.is_etf_or_reit AND s.series = ANY($3::text[])
            ORDER BY i.rs_rank DESC NULLS LAST, i.at20_cr DESC NULLS LAST, s.symbol ASC
            LIMIT 8
          ),
          fin AS (
            SELECT DISTINCT ON (f.stock_id, f.period_end)
                   f.stock_id, f.period_end, f.eps, f.opm_pct, f.sales_yoy_pct, f.profit_yoy_pct
            FROM financial_results f
            WHERE f.stock_id IN (SELECT stock_id FROM peers)
            ORDER BY f.stock_id, f.period_end DESC,
                     CASE WHEN f.basis = 'CONSOLIDATED' THEN 0 ELSE 1 END
          ),
          fin_ranked AS (
            SELECT *, ROW_NUMBER() OVER (PARTITION BY stock_id ORDER BY period_end DESC) AS rn
            FROM fin
          )
          SELECT p.symbol, p.company_name, p.close, p.ret_1d, p.ret_1m, p.ret_3m, p.ret_12m,
                 p.rs_rank, p.rsi_14, p.pct_from_52wh, p.stage, p.cap_tier, p.at20_cr,
                 CASE WHEN COUNT(fr.eps) FILTER (WHERE fr.rn <= 4) = 4
                           AND SUM(fr.eps) FILTER (WHERE fr.rn <= 4) > 0
                      THEN (p.close / SUM(fr.eps) FILTER (WHERE fr.rn <= 4))::float8 END AS pe_ttm,
                 MAX(fr.opm_pct) FILTER (WHERE fr.rn = 1)::float8 AS opm_pct,
                 MAX(fr.sales_yoy_pct) FILTER (WHERE fr.rn = 1)::float8 AS sales_yoy_pct,
                 MAX(fr.profit_yoy_pct) FILTER (WHERE fr.rn = 1)::float8 AS profit_yoy_pct
          FROM peers p
          LEFT JOIN fin_ranked fr ON fr.stock_id = p.stock_id
          GROUP BY p.stock_id, p.symbol, p.company_name, p.close, p.ret_1d, p.ret_1m, p.ret_3m,
                   p.ret_12m, p.rs_rank, p.rsi_14, p.pct_from_52wh, p.stage, p.cap_tier, p.at20_cr
          ORDER BY p.rs_rank DESC NULLS LAST, p.at20_cr DESC NULLS LAST, p.symbol ASC
          `,
          [snapshot.sector_id, sid, MAINBOARD_SERIES],
        )
      : Promise.resolve([]),
    query<Record<string, unknown>>(
      `
      SELECT f.period_end::text AS period_end, f.fy_label, f.basis,
             f.revenue_cr::float8 AS revenue_cr, f.sales_yoy_pct::float8 AS sales_yoy_pct,
             f.opm_pct::float8 AS opm_pct, f.net_profit_cr::float8 AS net_profit_cr,
             f.profit_yoy_pct::float8 AS profit_yoy_pct, f.profit_turn_flag, f.eps::float8 AS eps,
             to_char(f.filed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS filed_at_ist,
             f.filed_date::text AS filed_date, f.post_move_pct::float8 AS post_move_pct,
             ds.code AS source_code
      FROM financial_results f
      LEFT JOIN data_sources ds ON ds.source_id = f.source_id
      WHERE f.stock_id = $1
      ORDER BY f.period_end DESC,
               CASE WHEN f.basis = 'CONSOLIDATED' THEN 0 ELSE 1 END,
               f.filed_at DESC NULLS LAST
      `,
      [sid],
    ),
    snapshot.sector_id
      ? query<SectorContextRow>(
          `
          SELECT sec.name, sec.code, m.trade_date::text AS trade_date,
                 m.rs::float8 AS rs, m.rs_ratio::float8 AS rs_ratio,
                 m.rs_momentum::float8 AS rs_momentum, m.quadrant, m.rank_pos, m.members,
                 m.ret_1d::float8 AS ret_1d, m.ret_4w::float8 AS ret_4w,
                 m.pct_above_50dma::float8 AS pct_above_50dma, m.advances, m.declines
          FROM sector_metrics_daily m
          JOIN sectors sec ON sec.sector_id = m.sector_id
          JOIN indices b ON b.index_id = m.benchmark_index_id
          WHERE m.sector_id = $1 AND b.symbol = 'NIFTY_TOTAL_MARKET' AND m.timeframe = 'daily'
          ORDER BY m.trade_date DESC
          LIMIT 1
          `,
          [snapshot.sector_id],
        )
      : Promise.resolve([]),
    query<ShareholdingRow>(
      `
      SELECT period_end::text AS period_end,
             promoter_pct::float8 AS promoter_pct, fii_pct::float8 AS fii_pct,
             dii_pct::float8 AS dii_pct, government_pct::float8 AS government_pct,
             public_pct::float8 AS public_pct, pledge_pct::float8 AS pledge_pct
      FROM shareholding_quarterly
      WHERE stock_id = $1
      ORDER BY period_end DESC
      LIMIT 12
      `,
      [sid],
    ).catch(() => [] as ShareholdingRow[]),
  ]);

  // Preferred basis per quarter (CONSOLIDATED first, already ordered)
  const seenPeriods = new Set<string>();
  const financials: StockFinancialRow[] = [];
  for (const r of finRows) {
    const pe = String(r.period_end);
    if (seenPeriods.has(pe)) continue;
    seenPeriods.add(pe);
    if (financials.length < 8) {
      financials.push({
        period_end: pe,
        fy_label: String(r.fy_label ?? ""),
        basis: String(r.basis ?? ""),
        revenue_cr: numOrNull(r.revenue_cr),
        sales_yoy_pct: numOrNull(r.sales_yoy_pct),
        opm_pct: numOrNull(r.opm_pct),
        net_profit_cr: numOrNull(r.net_profit_cr),
        profit_yoy_pct: numOrNull(r.profit_yoy_pct),
        profit_turn_flag: (r.profit_turn_flag as string | null) ?? null,
        eps: numOrNull(r.eps),
        filed_at_ist: (r.filed_at_ist as string | null) ?? null,
        filed_date: (r.filed_date as string | null) ?? null,
        post_move_pct: numOrNull(r.post_move_pct),
        source_code: (r.source_code as string | null) ?? null,
      });
    }
  }

  const bars = barRows.slice(-760).map((b) => ({
    d: String(b.d),
    o: Number(b.o),
    h: Number(b.h),
    l: Number(b.l),
    c: Number(b.c),
    v: Number(b.v),
  }));

  return {
    snapshot,
    bars,
    barsSince: bars[0]?.d ?? null,
    barsSessions: bars.length,
    raw_close: snapshot.close !== null ? Number(snapshot.close) : null,
    adj_close: bars[bars.length - 1]?.c ?? null,
    peers: peerRows.map((p) => ({
      ...p,
      close: Number(p.close),
      ret_1d: numOrNull(p.ret_1d),
      ret_1m: numOrNull(p.ret_1m),
      ret_3m: numOrNull(p.ret_3m),
      ret_12m: numOrNull(p.ret_12m),
      rs_rank: numOrNull(p.rs_rank),
      rsi_14: numOrNull(p.rsi_14),
      pct_from_52wh: numOrNull(p.pct_from_52wh),
      cap_tier: p.cap_tier ?? null,
      at20_cr: numOrNull(p.at20_cr),
      pe_ttm: numOrNull(p.pe_ttm),
      opm_pct: numOrNull(p.opm_pct),
      sales_yoy_pct: numOrNull(p.sales_yoy_pct),
      profit_yoy_pct: numOrNull(p.profit_yoy_pct),
    })),
    shareholding: shpRows.map((r) => ({
      period_end: String(r.period_end),
      promoter_pct: numOrNull(r.promoter_pct),
      fii_pct: numOrNull(r.fii_pct),
      dii_pct: numOrNull(r.dii_pct),
      government_pct: numOrNull(r.government_pct),
      public_pct: numOrNull(r.public_pct),
      pledge_pct: numOrNull(r.pledge_pct),
    })),
    financials,
    financialsTotal: seenPeriods.size,
    sector: sectorRows[0] ?? null,
    computedAt: istComputedAt(),
  };
}

async function getTopLiquidStocksImpl(
  limit = 24,
): Promise<
  Array<{ symbol: string; company_name: string; sector_name: string | null; close: number; ret_1d: number | null; rs_rank: number | null; at20_cr: number | null }>
> {
  return query<{
    symbol: string;
    company_name: string;
    sector_name: string | null;
    close: number;
    ret_1d: number | null;
    rs_rank: number | null;
    at20_cr: number | null;
  }>(
    `
    WITH latest AS (SELECT MAX(trade_date) AS d FROM stock_indicators_daily)
    SELECT s.symbol, s.company_name, sec.name AS sector_name, dp.close::float8 AS close,
           i.ret_1d::float8 AS ret_1d, i.rs_rank::float8 AS rs_rank, i.at20_cr::float8 AS at20_cr
    FROM stock_indicators_daily i
    JOIN stocks s ON s.stock_id = i.stock_id
    LEFT JOIN sectors sec ON sec.sector_id = s.sector_id
    JOIN daily_prices dp ON dp.stock_id = i.stock_id AND dp.trade_date = i.trade_date
    WHERE i.trade_date = (SELECT d FROM latest)
      AND s.is_active AND NOT s.is_etf_or_reit AND s.series = ANY($2::text[])
      AND i.at20_cr IS NOT NULL
    ORDER BY i.at20_cr DESC NULLS LAST, s.symbol ASC
    LIMIT $1
    `,
    [limit, MAINBOARD_SERIES],
  );
}

/* ---------------------------------------------------------------------------------------
 * Sector Revenue & Profit (fund_v1.0)
 * ------------------------------------------------------------------------------------- */

export interface RevenueCompany {
  symbol: string;
  company_name: string;
  net_profit_cr: number | null;
  revenue_cr: number | null;
  profit_yoy_pct: number | null;
  sales_yoy_pct: number | null;
  profit_turn_flag: string | null;
}

export interface RevenueSectorCard {
  sector_id: number;
  code: string;
  name: string;
  reported_count: number;
  total_members: number;
  median_sales_yoy_pct: number | null;
  median_profit_yoy_pct: number | null;
  total_revenue_cr: number | null;
  total_net_profit_cr: number | null;
  median_opm_pct: number | null;
  profit_up_count: number;
  profit_down_count: number;
  blended_score: number | null;
  blended_rank: number | null;
  profit_growth_rank: number | null;
  sales_growth_rank: number | null;
  top: RevenueCompany[];
  bottom: RevenueCompany[];
}

export interface RevenueProfitSelected {
  period_end: string;
  fy_label: string;
  sectors: RevenueSectorCard[];
  rankedCount: number;
  totalSectors: number;
  totalReported: number;
  totalMembers: number;
}

export interface RevenueProfitPayload {
  quarters: Array<{ period_end: string; fy_label: string }>;
  selected: RevenueProfitSelected | null;
  minReported: number;
  status: string | null;
  lastSuccessAt: string | null;
  sectorsAwaiting: string[];
  computedAt: string;
}

async function getSectorRevenueProfitImpl(q?: string | null): Promise<RevenueProfitPayload> {
  const [quarterRows, fresh] = await Promise.all([
    query<{ period_end: string; fy_label: string }>(
      `
      SELECT DISTINCT period_end::text AS period_end, fy_label
      FROM sector_fundamentals_quarterly
      ORDER BY period_end DESC
      `,
    ),
    getFreshnessMap(),
  ]);
  const freshSf = fresh.sector_fundamentals ?? null;
  const details = (freshSf?.details_json ?? {}) as Record<string, unknown>;
  const minReported = Number(details.min_reported_for_rank ?? 2);
  const quarters = quarterRows.map((r) => ({ period_end: String(r.period_end), fy_label: String(r.fy_label) }));
  const computedAt = istComputedAt();
  if (quarters.length === 0) {
    return {
      quarters: [],
      selected: null,
      minReported,
      status: freshSf?.status ?? null,
      lastSuccessAt: freshSf?.last_success_at ?? null,
      sectorsAwaiting: Array.isArray(details.sectors_awaiting_results)
        ? (details.sectors_awaiting_results as unknown[]).map(String)
        : [],
      computedAt,
    };
  }
  const selectedQuarter = q && quarters.some((x) => x.period_end === q) ? q : quarters[0].period_end;
  const selectedLabel = quarters.find((x) => x.period_end === selectedQuarter)?.fy_label ?? "";

  const [aggRows, companyRows] = await Promise.all([
    query<Record<string, unknown>>(
      `
      SELECT sf.sector_id, sec.code, sec.name, sf.reported_count, sf.total_members,
             sf.median_sales_yoy_pct::float8 AS median_sales_yoy_pct,
             sf.median_profit_yoy_pct::float8 AS median_profit_yoy_pct,
             sf.total_revenue_cr::float8 AS total_revenue_cr,
             sf.total_net_profit_cr::float8 AS total_net_profit_cr,
             sf.median_opm_pct::float8 AS median_opm_pct,
             sf.profit_up_count, sf.profit_down_count,
             sf.blended_score::float8 AS blended_score, sf.blended_rank,
             sf.profit_growth_rank, sf.sales_growth_rank
      FROM sector_fundamentals_quarterly sf
      JOIN sectors sec ON sec.sector_id = sf.sector_id
      WHERE sf.period_end = $1::date
      ORDER BY sf.blended_score DESC NULLS LAST, sf.reported_count DESC, sec.name ASC
      `,
      [selectedQuarter],
    ),
    query<Record<string, unknown>>(
      `
      SELECT DISTINCT ON (f.stock_id)
             s.stock_id, s.symbol, s.company_name, s.sector_id,
             f.net_profit_cr::float8 AS net_profit_cr, f.revenue_cr::float8 AS revenue_cr,
             f.profit_yoy_pct::float8 AS profit_yoy_pct, f.sales_yoy_pct::float8 AS sales_yoy_pct,
             f.profit_turn_flag
      FROM financial_results f
      JOIN stocks s ON s.stock_id = f.stock_id
      WHERE f.period_end = $1::date
        AND s.is_active AND NOT s.is_etf_or_reit
        AND s.series = ANY($2::text[])
        AND s.sector_id IS NOT NULL
      ORDER BY f.stock_id, CASE WHEN f.basis = 'CONSOLIDATED' THEN 0 ELSE 1 END
      `,
      [selectedQuarter, MAINBOARD_SERIES],
    ),
  ]);

  const bySector = new Map<number, RevenueCompany[]>();
  for (const r of companyRows) {
    const sid = Number(r.sector_id);
    const co: RevenueCompany = {
      symbol: String(r.symbol),
      company_name: String(r.company_name ?? ""),
      net_profit_cr: numOrNull(r.net_profit_cr),
      revenue_cr: numOrNull(r.revenue_cr),
      profit_yoy_pct: numOrNull(r.profit_yoy_pct),
      sales_yoy_pct: numOrNull(r.sales_yoy_pct),
      profit_turn_flag: (r.profit_turn_flag as string | null) ?? null,
    };
    (bySector.get(sid) ?? bySector.set(sid, []).get(sid)!).push(co);
  }

  const sectors: RevenueSectorCard[] = aggRows.map((r) => {
    const sectorId = Number(r.sector_id);
    const cos = (bySector.get(sectorId) ?? []).filter((c) => c.profit_yoy_pct !== null);
    const ranked = [...cos].sort(
      (a, b) => (b.profit_yoy_pct ?? 0) - (a.profit_yoy_pct ?? 0) || a.symbol.localeCompare(b.symbol),
    );
    const top = ranked.slice(0, 2);
    const topSymbols = new Set(top.map((t) => t.symbol));
    const bottom = [...ranked]
      .reverse()
      .filter((c) => !topSymbols.has(c.symbol))
      .slice(0, 2);
    return {
      sector_id: sectorId,
      code: String(r.code),
      name: String(r.name),
      reported_count: Number(r.reported_count),
      total_members: Number(r.total_members),
      median_sales_yoy_pct: numOrNull(r.median_sales_yoy_pct),
      median_profit_yoy_pct: numOrNull(r.median_profit_yoy_pct),
      total_revenue_cr: numOrNull(r.total_revenue_cr),
      total_net_profit_cr: numOrNull(r.total_net_profit_cr),
      median_opm_pct: numOrNull(r.median_opm_pct),
      profit_up_count: Number(r.profit_up_count ?? 0),
      profit_down_count: Number(r.profit_down_count ?? 0),
      blended_score: numOrNull(r.blended_score),
      blended_rank: numOrNull(r.blended_rank),
      profit_growth_rank: numOrNull(r.profit_growth_rank),
      sales_growth_rank: numOrNull(r.sales_growth_rank),
      top,
      bottom,
    };
  });

  const selected: RevenueProfitSelected = {
    period_end: selectedQuarter,
    fy_label: selectedLabel,
    sectors,
    rankedCount: sectors.filter((s) => s.blended_rank !== null).length,
    totalSectors: sectors.length,
    totalReported: sectors.reduce((acc, s) => acc + s.reported_count, 0),
    totalMembers: sectors.reduce((acc, s) => acc + s.total_members, 0),
  };

  return {
    quarters,
    selected,
    minReported,
    status: freshSf?.status ?? null,
    lastSuccessAt: freshSf?.last_success_at ?? null,
    sectorsAwaiting: Array.isArray(details.sectors_awaiting_results)
      ? (details.sectors_awaiting_results as unknown[]).map(String)
      : [],
    computedAt,
  };
}

// Cached read models (see lib/cache.ts). Personal data is never cached.
export const getScreenerUniverse = cachedRead("getScreenerUniverse", 300, getScreenerUniverseImpl);
export const getScreenerMeta = cachedRead("getScreenerMeta", 300, getScreenerMetaImpl);
export const getSparklines = cachedRead("getSparklines", 300, getSparklinesImpl);
export const getScreenerSectors = cachedRead("getScreenerSectors", 3600, getScreenerSectorsImpl);
export const getEarningsData = cachedRead("getEarningsData", 300, getEarningsDataImpl);
export const getTopLiquidStocks = cachedRead("getTopLiquidStocks", 300, getTopLiquidStocksImpl);
export const getSectorRevenueProfit = cachedRead("getSectorRevenueProfit", 300, getSectorRevenueProfitImpl);
