/**
 * Shared types for Wave A3 Studies pages (/studies/*). Client-safe.
 * Multibaggers/Comebacks snapshots come from research_studies (see lib/research.ts);
 * Growth Leaders is computed on read from sector fundamentals + financial_results.
 */

export interface GrowthLeaderRow {
  symbol: string;
  company_name: string;
  sector_name: string | null;
  revenue_cr: number | null;
  net_profit_cr: number | null;
  sales_yoy_pct: number | null;
  profit_yoy_pct: number | null;
  opm_pct: number | null;
  /** Mean of sales/profit YoY, each capped at +200% so one-off spikes don't dominate. */
  growth_score: number;
  rs_rank: number | null;
  ret_12m: number | null;
  close: number | null;
}

export interface GrowthSectorRow {
  sector_id: number;
  name: string;
  reported_count: number;
  total_members: number;
  median_sales_yoy_pct: number | null;
  median_profit_yoy_pct: number | null;
  median_opm_pct: number | null;
  blended_rank: number | null;
  profit_up_count: number;
  profit_down_count: number;
}

export interface GrowthLeadersPayload {
  period_end: string | null;
  fy_label: string | null;
  sectors: GrowthSectorRow[];
  growers: GrowthLeaderRow[];
  computedAt: string;
}

/** Sales/PAT CAGR enrichment for multibagger episode symbols (TTM vs ~3y earlier TTM). */
export interface SymbolCagr {
  symbol: string;
  sales_cagr_pct: number | null;
  pat_cagr_pct: number | null;
  years: number | null;
  latest_period_end: string | null;
}
