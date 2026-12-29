/**
 * Phase 4 Institutional Flows — server-side data access.
 * Never import this file from a client component (it imports ./db).
 */

import { query } from "./db";
import { cachedRead } from "./cache";
import { getFreshnessMap, type FreshnessRow } from "./queries";
import {
  FPI_BACKTEST_INDEX_MAP,
  FPI_CUM_WINDOW,
  FPI_SECTOR_NAMES,
  computeCashStreak,
  type CashFlowDay,
  type CashPayload,
  type CashSegmentPayload,
  type FpiAggregateRow,
  type FpiBacktestRow,
  type FpiHeatmap,
  type FpiPeriodOption,
  type FpiSelectedPeriod,
  type FpiSectorPayload,
  type FpiSectorRow,
  type DealRow,
  type DealsPayload,
  type ShareholdingScreenRow,
  type ShareholdingScreensPayload,
} from "./flows";

export interface FlowsPayload {
  cash: CashPayload;
  fpi: FpiSectorPayload;
  freshness: {
    institutional_flows?: FreshnessRow;
    fpi_sector_flows?: FreshnessRow;
  };
}

const SEGMENT_META: Record<string, { label: string; note: string; order: number }> = {
  CASH_PROVISIONAL: {
    label: "NSE combined provisional (NSE + BSE + MSEI)",
    note: "Headline FII/FPI & DII cash-market buy, sell and net published by NSE after the close. Provisional and subject to revision by the exchange.",
    order: 0,
  },
  NSE_CASH: {
    label: "Upstox NSE cash only",
    note: "NSE cash segment only, from the optional Upstox Market Information API. Stored separately and never blended with the combined provisional series.",
    order: 1,
  },
};

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

interface RawCashRow {
  trade_date: string;
  category: string;
  segment: string;
  buy_cr: number;
  sell_cr: number;
  net_cr: number;
  is_provisional: boolean;
}

function buildCashSegments(rows: RawCashRow[]): CashSegmentPayload[] {
  const bySegment = new Map<string, Map<string, Partial<CashFlowDay> & { provisional?: boolean }>>();
  for (const r of rows) {
    const seg = r.segment;
    if (!bySegment.has(seg)) bySegment.set(seg, new Map());
    const byDate = bySegment.get(seg)!;
    const day = byDate.get(r.trade_date) ?? { date: r.trade_date, provisional: false };
    if (r.category === "FII") {
      day.fii_buy = r.buy_cr;
      day.fii_sell = r.sell_cr;
      day.fii_net = r.net_cr;
    } else if (r.category === "DII") {
      day.dii_buy = r.buy_cr;
      day.dii_sell = r.sell_cr;
      day.dii_net = r.net_cr;
    }
    day.provisional = Boolean(day.provisional || r.is_provisional);
    byDate.set(r.trade_date, day);
  }

  const segments: CashSegmentPayload[] = [];
  for (const [segKey, byDate] of bySegment.entries()) {
    const days: CashFlowDay[] = Array.from(byDate.values())
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .map((d) => {
        const fiiNet = d.fii_net ?? null;
        const diiNet = d.dii_net ?? null;
        return {
          date: String(d.date),
          fii_buy: d.fii_buy ?? null,
          fii_sell: d.fii_sell ?? null,
          fii_net: fiiNet,
          dii_buy: d.dii_buy ?? null,
          dii_sell: d.dii_sell ?? null,
          dii_net: diiNet,
          combined_net: fiiNet !== null && diiNet !== null ? round2(fiiNet + diiNet) : null,
          provisional: Boolean(d.provisional),
        };
      });
    const meta = SEGMENT_META[segKey] ?? {
      label: segKey,
      note: "Institutional cash flow series stored under this segment key.",
      order: 50,
    };
    segments.push({
      key: segKey,
      label: meta.label,
      note: meta.note,
      days,
      streaks: {
        fii: computeCashStreak(days, "FII"),
        dii: computeCashStreak(days, "DII"),
      },
      latest: days.length ? days[days.length - 1] : null,
      first_date: days.length ? days[0].date : null,
      last_date: days.length ? days[days.length - 1].date : null,
    });
  }
  segments.sort((a, b) => {
    const oa = SEGMENT_META[a.key]?.order ?? 50;
    const ob = SEGMENT_META[b.key]?.order ?? 50;
    return oa - ob || a.key.localeCompare(b.key);
  });
  return segments;
}

async function getCashFlowsPayloadImpl(): Promise<CashPayload> {
  const [rows, freshness] = await Promise.all([
    query<RawCashRow>(`
      SELECT trade_date::text AS trade_date, category, segment,
             buy_cr::float8 AS buy_cr, sell_cr::float8 AS sell_cr, net_cr::float8 AS net_cr,
             is_provisional
      FROM institutional_flows_daily
      ORDER BY segment ASC, trade_date ASC, category ASC
    `),
    getFreshnessMap(),
  ]);
  const segments = buildCashSegments(rows);
  const fr = freshness.institutional_flows;
  const details = (fr?.details_json ?? {}) as Record<string, unknown>;
  const preferred = typeof details.primary_segment === "string" ? details.primary_segment : "CASH_PROVISIONAL";
  const primary = segments.find((s) => s.key === preferred)?.key ?? segments[0]?.key ?? null;
  return {
    segments,
    primary,
    expected_session: typeof details.expected_session === "string" ? details.expected_session : null,
    upstox_configured: Boolean(details.upstox_configured),
  };
}

interface RawFpiRow {
  period_end: string;
  period_start: string;
  sector_name: string;
  row_type: string;
  display_order: number;
  net_equity_cr: number | null;
  net_debt_cr: number | null;
  net_hybrid_cr: number | null;
  net_total_cr: number | null;
  auc_equity_cr: number | null;
  auc_debt_cr: number | null;
  auc_hybrid_cr: number | null;
  auc_total_cr: number | null;
  equity_streak_len: number | null;
  equity_streak_dir: number | null;
  cum_6m_net_equity_cr: number | null;
}

function aggregateOf(r: RawFpiRow): FpiAggregateRow {
  return {
    sector_name: r.sector_name,
    net_equity_cr: r.net_equity_cr,
    net_debt_cr: r.net_debt_cr,
    net_hybrid_cr: r.net_hybrid_cr,
    net_total_cr: r.net_total_cr,
    auc_equity_cr: r.auc_equity_cr,
    auc_debt_cr: r.auc_debt_cr,
    auc_hybrid_cr: r.auc_hybrid_cr,
    auc_total_cr: r.auc_total_cr,
  };
}

function sectorOrder(name: string): number {
  const idx = FPI_SECTOR_NAMES.indexOf(name);
  return idx === -1 ? 900 : idx + 1;
}

async function getFpiSectorPayloadImpl(period?: string | null): Promise<FpiSectorPayload> {
  const periodRows = await query<{
    period_end: string;
    period_start: string;
    sectors: string;
    total_net_equity_cr: number | null;
    total_net_total_cr: number | null;
    total_auc_total_cr: number | null;
  }>(`
    SELECT period_end::text AS period_end,
           MIN(period_start)::text AS period_start,
           COUNT(*) FILTER (WHERE row_type = 'SECTOR')::text AS sectors,
           MAX(net_equity_cr) FILTER (WHERE row_type = 'TOTAL')::float8 AS total_net_equity_cr,
           MAX(net_total_cr) FILTER (WHERE row_type = 'TOTAL')::float8 AS total_net_total_cr,
           MAX(auc_total_cr) FILTER (WHERE row_type = 'TOTAL')::float8 AS total_auc_total_cr
    FROM fpi_sector_flows
    GROUP BY period_end
    ORDER BY period_end DESC
  `);
  const periods: FpiPeriodOption[] = periodRows.map((p) => ({
    period_end: p.period_end,
    period_start: p.period_start,
    sectors: Number(p.sectors),
    total_net_equity_cr: p.total_net_equity_cr,
    total_net_total_cr: p.total_net_total_cr,
    total_auc_total_cr: p.total_auc_total_cr,
  }));

  const mapped = FPI_SECTOR_NAMES.filter((s) => s in FPI_BACKTEST_INDEX_MAP);
  const unmapped = FPI_SECTOR_NAMES.filter((s) => !(s in FPI_BACKTEST_INDEX_MAP));

  if (periods.length === 0) {
    return {
      periods: [],
      selected_period_end: null,
      selected: null,
      heatmap: { periods: [], rows: [] },
      backtest: [],
      mapped_sectors: mapped,
      unmapped_sectors: unmapped,
      backtest_threshold_cr: 1000,
      cum_window: FPI_CUM_WINDOW,
    };
  }

  const requested = period && periods.some((p) => p.period_end === period) ? period : periods[0].period_end;
  const prevIndex = periods.findIndex((p) => p.period_end === requested) + 1;
  const prevPeriodEnd = prevIndex < periods.length ? periods[prevIndex].period_end : null;

  const selectedRows = await query<RawFpiRow>(`
    SELECT period_end::text AS period_end, period_start::text AS period_start, sector_name, row_type,
           display_order, net_equity_cr::float8 AS net_equity_cr, net_debt_cr::float8 AS net_debt_cr,
           net_hybrid_cr::float8 AS net_hybrid_cr, net_total_cr::float8 AS net_total_cr,
           auc_equity_cr::float8 AS auc_equity_cr, auc_debt_cr::float8 AS auc_debt_cr,
           auc_hybrid_cr::float8 AS auc_hybrid_cr, auc_total_cr::float8 AS auc_total_cr,
           equity_streak_len, equity_streak_dir, cum_6m_net_equity_cr::float8 AS cum_6m_net_equity_cr
    FROM fpi_sector_flows
    WHERE period_end = $1::date
    ORDER BY display_order ASC, sector_name ASC
  `, [requested]);

  let prevNetBySector = new Map<string, number | null>();
  if (prevPeriodEnd) {
    const prevRows = await query<{ sector_name: string; net_equity_cr: number | null }>(`
      SELECT sector_name, net_equity_cr::float8 AS net_equity_cr
      FROM fpi_sector_flows
      WHERE period_end = $1::date AND row_type = 'SECTOR'
    `, [prevPeriodEnd]);
    prevNetBySector = new Map(prevRows.map((r) => [r.sector_name, r.net_equity_cr]));
  }

  const sectorRows = selectedRows
    .filter((r) => r.row_type === "SECTOR")
    .sort((a, b) => sectorOrder(a.sector_name) - sectorOrder(b.sector_name) || a.display_order - b.display_order);
  const sectors: FpiSectorRow[] = sectorRows.map((r) => ({
    sector_name: r.sector_name,
    display_order: r.display_order,
    net_equity_cr: r.net_equity_cr,
    net_debt_cr: r.net_debt_cr,
    net_hybrid_cr: r.net_hybrid_cr,
    net_total_cr: r.net_total_cr,
    auc_equity_cr: r.auc_equity_cr,
    auc_debt_cr: r.auc_debt_cr,
    auc_hybrid_cr: r.auc_hybrid_cr,
    auc_total_cr: r.auc_total_cr,
    equity_streak_len: r.equity_streak_len,
    equity_streak_dir: r.equity_streak_dir,
    cum_6m_net_equity_cr: r.cum_6m_net_equity_cr,
    prev_net_equity_cr: prevNetBySector.get(r.sector_name) ?? null,
    mapped_index: FPI_BACKTEST_INDEX_MAP[r.sector_name] ?? null,
  }));
  const otherRow = selectedRows.find((r) => r.row_type === "OTHER") ?? null;
  const totalRow = selectedRows.find((r) => r.row_type === "TOTAL") ?? null;
  const selected: FpiSelectedPeriod = {
    period_start: selectedRows[0]?.period_start ?? null,
    period_end: requested,
    sectors,
    others: otherRow ? aggregateOf(otherRow) : null,
    total: totalRow ? aggregateOf(totalRow) : null,
  };

  // Heatmap: last 12 stored fortnights ending at (and including) the selected period.
  const endingPeriods = periods.filter((p) => p.period_end <= requested).slice(0, FPI_CUM_WINDOW).reverse();
  const heatPeriodEnds = endingPeriods.map((p) => p.period_end);
  let heatmap: FpiHeatmap = { periods: endingPeriods.map((p) => ({ period_end: p.period_end, period_start: p.period_start })), rows: [] };
  if (heatPeriodEnds.length > 0) {
    const heatRows = await query<{ period_end: string; sector_name: string; net_equity_cr: number | null }>(`
      SELECT period_end::text AS period_end, sector_name, net_equity_cr::float8 AS net_equity_cr
      FROM fpi_sector_flows
      WHERE row_type = 'SECTOR' AND period_end = ANY($1::date[])
    `, [heatPeriodEnds]);
    const cell = new Map<string, number | null>();
    const names = new Set<string>(FPI_SECTOR_NAMES);
    for (const r of heatRows) {
      cell.set(`${r.period_end}|${r.sector_name}`, r.net_equity_cr);
      names.add(r.sector_name);
    }
    const ordered = Array.from(names).sort(
      (a, b) => sectorOrder(a) - sectorOrder(b) || a.localeCompare(b),
    );
    heatmap = {
      periods: heatPeriodEnds.map((pe) => ({
        period_end: pe,
        period_start: endingPeriods.find((p) => p.period_end === pe)?.period_start ?? pe,
      })),
      rows: ordered.map((name) => ({
        sector_name: name,
        values: heatPeriodEnds.map((pe) => cell.get(`${pe}|${name}`) ?? null),
      })),
    };
  }

  const backtestRows = await query<FpiBacktestRow>(`
    SELECT signal, horizon, as_of_period_end::text AS as_of_period_end,
           threshold_cr::float8 AS threshold_cr, observations, fortnights, mapped_sectors,
           avg_sector_return_pct::float8 AS avg_sector_return_pct,
           avg_benchmark_return_pct::float8 AS avg_benchmark_return_pct,
           avg_excess_return_pct::float8 AS avg_excess_return_pct,
           hit_rate_pct::float8 AS hit_rate_pct,
           formula_version
    FROM fpi_sector_backtest
    ORDER BY CASE WHEN signal = 'BUY' THEN 0 ELSE 1 END,
             CASE WHEN horizon = 'SAME' THEN 0 ELSE 1 END
  `);
  const backtestThreshold = backtestRows[0]?.threshold_cr ?? 1000;

  return {
    periods,
    selected_period_end: requested,
    selected,
    heatmap,
    backtest: backtestRows,
    mapped_sectors: mapped,
    unmapped_sectors: unmapped,
    backtest_threshold_cr: backtestThreshold,
    cum_window: FPI_CUM_WINDOW,
  };
}

async function getFlowsPayloadImpl(period?: string | null): Promise<FlowsPayload> {
  const [cash, fpi, freshness] = await Promise.all([
    getCashFlowsPayload(),
    getFpiSectorPayload(period),
    getFreshnessMap(),
  ]);
  return {
    cash,
    fpi,
    freshness: {
      institutional_flows: freshness.institutional_flows,
      fpi_sector_flows: freshness.fpi_sector_flows,
    },
  };
}

// Cached read models (see lib/cache.ts). Personal data is never cached.
export const getCashFlowsPayload = cachedRead("getCashFlowsPayload", 300, getCashFlowsPayloadImpl);
export const getFpiSectorPayload = cachedRead("getFpiSectorPayload", 300, getFpiSectorPayloadImpl);
export const getFlowsPayload = cachedRead("getFlowsPayload", 300, getFlowsPayloadImpl);

/* ---------------------------------------------------------------------------------------
 * Bulk/block deals + shareholding screens (Wave B). Tables are additive; guard with
 * to_regclass so the page renders an empty state before the first sync creates them.
 * ------------------------------------------------------------------------------------- */

async function tableExists(name: string): Promise<boolean> {
  const rows = await query<{ ok: boolean }>(
    `SELECT to_regclass($1) IS NOT NULL AS ok`,
    [`public.${name}`],
  );
  return Boolean(rows[0]?.ok);
}

async function getDealsPayloadImpl(): Promise<DealsPayload> {
  if (!(await tableExists("bulk_block_deals"))) {
    return { rows: [], total: 0, latest_date: null, bulk_count: 0, block_count: 0 };
  }
  const [rows, agg] = await Promise.all([
    query<DealRow>(`
      SELECT trade_date::text AS trade_date, deal_type, symbol, security_name, client_name,
             side, quantity::float8 AS quantity, price::float8 AS price,
             value_cr::float8 AS value_cr, pct_equity::float8 AS pct_equity
      FROM bulk_block_deals
      ORDER BY trade_date DESC, value_cr DESC
      LIMIT 2000
    `),
    query<{ total: string; latest_date: string | null; bulk: string; block: string }>(`
      SELECT COUNT(*)::text AS total, MAX(trade_date)::text AS latest_date,
             COUNT(*) FILTER (WHERE deal_type = 'BULK')::text AS bulk,
             COUNT(*) FILTER (WHERE deal_type = 'BLOCK')::text AS block
      FROM bulk_block_deals
    `),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, quantity: Number(r.quantity), price: Number(r.price), value_cr: Number(r.value_cr) })),
    total: Number(agg[0]?.total ?? 0),
    latest_date: agg[0]?.latest_date ?? null,
    bulk_count: Number(agg[0]?.bulk ?? 0),
    block_count: Number(agg[0]?.block ?? 0),
  };
}

async function getShareholdingScreensPayloadImpl(): Promise<ShareholdingScreensPayload> {
  if (!(await tableExists("shareholding_quarterly"))) {
    return { rows: [], stocks_covered: 0, latest_period_end: null };
  }
  const rows = await query<ShareholdingScreenRow>(`
    WITH ranked AS (
      SELECT sh.*, ROW_NUMBER() OVER (PARTITION BY sh.stock_id ORDER BY sh.period_end DESC) AS rn
      FROM shareholding_quarterly sh
    ),
    latest_ind AS (SELECT MAX(trade_date) AS d FROM stock_indicators_daily)
    SELECT s.symbol, s.company_name, sec.name AS sector_name,
           cur.period_end::text AS period_end,
           prev.period_end::text AS prev_period_end,
           cur.promoter_pct::float8 AS promoter_pct,
           cur.fii_pct::float8 AS fii_pct,
           cur.dii_pct::float8 AS dii_pct,
           cur.public_pct::float8 AS public_pct,
           (cur.promoter_pct - prev.promoter_pct)::float8 AS promoter_chg,
           (cur.fii_pct - prev.fii_pct)::float8 AS fii_chg,
           (cur.dii_pct - prev.dii_pct)::float8 AS dii_chg,
           dp.close::float8 AS close,
           i.rs_rank::float8 AS rs_rank
    FROM ranked cur
    JOIN stocks s ON s.stock_id = cur.stock_id
    LEFT JOIN sectors sec ON sec.sector_id = s.sector_id
    LEFT JOIN ranked prev ON prev.stock_id = cur.stock_id AND prev.rn = 2
    LEFT JOIN stock_indicators_daily i
      ON i.stock_id = cur.stock_id AND i.trade_date = (SELECT d FROM latest_ind)
    LEFT JOIN daily_prices dp
      ON dp.stock_id = cur.stock_id AND dp.trade_date = i.trade_date
    WHERE cur.rn = 1 AND s.is_active AND NOT s.is_etf_or_reit
    ORDER BY s.symbol ASC
  `);
  const latest = rows.reduce<string | null>(
    (acc, r) => (acc === null || r.period_end > acc ? r.period_end : acc),
    null,
  );
  return { rows, stocks_covered: rows.length, latest_period_end: latest };
}

export const getDealsPayload = cachedRead("getDealsPayload", 300, getDealsPayloadImpl);
export const getShareholdingScreensPayload = cachedRead(
  "getShareholdingScreensPayload",
  300,
  getShareholdingScreensPayloadImpl,
);
