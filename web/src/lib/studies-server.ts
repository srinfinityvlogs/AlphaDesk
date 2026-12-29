import { query } from "./db";
import { cachedRead } from "./cache";
import { getSectorRevenueProfit } from "./stocks-server";
import type { GrowthLeaderRow, GrowthLeadersPayload, SymbolCagr } from "./studies";

/**
 * Server-only data access for Wave A3 Studies pages.
 * Shared EOD/fundamental data only — cached via cachedRead (see lib/cache.ts).
 */

const MAINBOARD_SERIES = ["EQ", "BE", "BZ"];

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

function istComputedAt(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
}

/* --------------------------------------------------------------------------------------- */
/* Growth Leaders: sector growth ranking + fastest-growing companies (latest quarter)       */
/* --------------------------------------------------------------------------------------- */

async function getGrowthLeadersImpl(): Promise<GrowthLeadersPayload> {
  const revenue = await getSectorRevenueProfit();
  const selected = revenue.selected;
  if (!selected) {
    return { period_end: null, fy_label: null, sectors: [], growers: [], computedAt: istComputedAt() };
  }

  const rows = await query<Record<string, unknown>>(
    `
    WITH latest_ind AS (SELECT MAX(trade_date) AS d FROM stock_indicators_daily),
    results AS (
      SELECT DISTINCT ON (f.stock_id)
             f.stock_id, f.revenue_cr, f.net_profit_cr, f.sales_yoy_pct,
             f.profit_yoy_pct, f.opm_pct
      FROM financial_results f
      WHERE f.period_end = $1::date
      ORDER BY f.stock_id, CASE WHEN f.basis = 'CONSOLIDATED' THEN 0 ELSE 1 END
    )
    SELECT s.symbol, s.company_name, sec.name AS sector_name,
           r.revenue_cr::float8 AS revenue_cr, r.net_profit_cr::float8 AS net_profit_cr,
           r.sales_yoy_pct::float8 AS sales_yoy_pct, r.profit_yoy_pct::float8 AS profit_yoy_pct,
           r.opm_pct::float8 AS opm_pct,
           i.rs_rank::float8 AS rs_rank, i.ret_12m::float8 AS ret_12m,
           dp.close::float8 AS close
    FROM results r
    JOIN stocks s ON s.stock_id = r.stock_id
    LEFT JOIN sectors sec ON sec.sector_id = s.sector_id
    LEFT JOIN stock_indicators_daily i
      ON i.stock_id = s.stock_id AND i.trade_date = (SELECT d FROM latest_ind)
    LEFT JOIN daily_prices dp ON dp.stock_id = s.stock_id AND dp.trade_date = i.trade_date
    WHERE s.is_active AND NOT s.is_etf_or_reit AND s.series = ANY($2::text[])
      AND r.sales_yoy_pct IS NOT NULL AND r.profit_yoy_pct IS NOT NULL
      AND r.revenue_cr >= 50 AND r.net_profit_cr > 0
    `,
    [selected.period_end, MAINBOARD_SERIES],
  );

  const cap = (v: number) => Math.max(-100, Math.min(200, v));
  const growers: GrowthLeaderRow[] = rows
    .map((r) => {
      const sales = numOrNull(r.sales_yoy_pct);
      const profit = numOrNull(r.profit_yoy_pct);
      return {
        symbol: String(r.symbol),
        company_name: String(r.company_name ?? ""),
        sector_name: (r.sector_name as string | null) ?? null,
        revenue_cr: numOrNull(r.revenue_cr),
        net_profit_cr: numOrNull(r.net_profit_cr),
        sales_yoy_pct: sales,
        profit_yoy_pct: profit,
        opm_pct: numOrNull(r.opm_pct),
        growth_score: Math.round(((cap(sales ?? 0) + cap(profit ?? 0)) / 2) * 10) / 10,
        rs_rank: numOrNull(r.rs_rank),
        ret_12m: numOrNull(r.ret_12m),
        close: numOrNull(r.close),
      };
    })
    .filter((g) => g.growth_score > 0)
    .sort((a, b) => b.growth_score - a.growth_score || a.symbol.localeCompare(b.symbol))
    .slice(0, 100);

  return {
    period_end: selected.period_end,
    fy_label: selected.fy_label,
    sectors: selected.sectors.map((s) => ({
      sector_id: s.sector_id,
      name: s.name,
      reported_count: s.reported_count,
      total_members: s.total_members,
      median_sales_yoy_pct: s.median_sales_yoy_pct,
      median_profit_yoy_pct: s.median_profit_yoy_pct,
      median_opm_pct: s.median_opm_pct,
      blended_rank: s.blended_rank,
      profit_up_count: s.profit_up_count,
      profit_down_count: s.profit_down_count,
    })),
    growers,
    computedAt: istComputedAt(),
  };
}

/* --------------------------------------------------------------------------------------- */
/* Sales/PAT CAGR for a symbol list (multibagger enrichment)                                */
/* --------------------------------------------------------------------------------------- */

async function getSymbolCagrsImpl(symbols: string[]): Promise<SymbolCagr[]> {
  const wanted = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))].slice(0, 200);
  if (wanted.length === 0) return [];
  const rows = await query<Record<string, unknown>>(
    `
    SELECT s.symbol, f.period_end::text AS period_end, f.basis,
           f.revenue_cr::float8 AS revenue_cr, f.net_profit_cr::float8 AS net_profit_cr
    FROM financial_results f
    JOIN stocks s ON s.stock_id = f.stock_id
    WHERE s.symbol = ANY($1::text[])
    ORDER BY s.symbol, f.period_end ASC,
             CASE WHEN f.basis = 'CONSOLIDATED' THEN 0 ELSE 1 END
    `,
    [wanted],
  );

  interface Q { periodEnd: string; revenue: number | null; pat: number | null }
  const bySymbol = new Map<string, Q[]>();
  for (const r of rows) {
    const symbol = String(r.symbol);
    const list = bySymbol.get(symbol) ?? [];
    const periodEnd = String(r.period_end);
    if (list.length > 0 && list[list.length - 1].periodEnd === periodEnd) continue; // preferred basis first
    list.push({ periodEnd, revenue: numOrNull(r.revenue_cr), pat: numOrNull(r.net_profit_cr) });
    bySymbol.set(symbol, list);
  }

  const ttm = (qs: Q[], endIdx: number, key: "revenue" | "pat"): number | null => {
    if (endIdx < 3) return null;
    let sum = 0;
    for (let i = endIdx - 3; i <= endIdx; i += 1) {
      const v = qs[i][key];
      if (v === null) return null;
      sum += v;
    }
    return sum;
  };

  return wanted.map((symbol) => {
    const qs = bySymbol.get(symbol) ?? [];
    const empty: SymbolCagr = {
      symbol,
      sales_cagr_pct: null,
      pat_cagr_pct: null,
      years: null,
      latest_period_end: qs[qs.length - 1]?.periodEnd ?? null,
    };
    if (qs.length < 8) return empty;
    const latestIdx = qs.length - 1;
    const latestDate = new Date(`${qs[latestIdx].periodEnd}T00:00:00Z`).getTime();
    // Anchor TTM ending closest to 3 years before the latest quarter (at least 2 years back).
    let anchorIdx = -1;
    let bestDiff = Infinity;
    for (let i = 3; i < latestIdx - 3; i += 1) {
      const yearsBack = (latestDate - new Date(`${qs[i].periodEnd}T00:00:00Z`).getTime()) / (365.25 * 86400_000);
      if (yearsBack < 2) continue;
      const diff = Math.abs(yearsBack - 3);
      if (diff < bestDiff) {
        bestDiff = diff;
        anchorIdx = i;
      }
    }
    if (anchorIdx < 0) return empty;
    const years =
      (latestDate - new Date(`${qs[anchorIdx].periodEnd}T00:00:00Z`).getTime()) / (365.25 * 86400_000);
    const cagr = (key: "revenue" | "pat"): number | null => {
      const now = ttm(qs, latestIdx, key);
      const then = ttm(qs, anchorIdx, key);
      if (now === null || then === null || now <= 0 || then <= 0 || years <= 0) return null;
      return Math.round((Math.pow(now / then, 1 / years) - 1) * 1000) / 10;
    };
    return {
      symbol,
      sales_cagr_pct: cagr("revenue"),
      pat_cagr_pct: cagr("pat"),
      years: Math.round(years * 10) / 10,
      latest_period_end: qs[latestIdx].periodEnd,
    };
  });
}

export const getGrowthLeaders = cachedRead("getGrowthLeaders", 300, getGrowthLeadersImpl);
export const getSymbolCagrs = cachedRead("getSymbolCagrs", 300, getSymbolCagrsImpl);
