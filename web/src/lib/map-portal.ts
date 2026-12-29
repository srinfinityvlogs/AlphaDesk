/** Client-safe types for the F&O Live Map and Chart Portal. */

export interface LiveMapRow {
  symbol: string;
  company_name: string;
  sector_name: string | null;
  close: number;
  ret_1d: number | null;
  ret_1w: number | null;
  ret_1m: number | null;
  rs_rank: number | null;
  rsi_14: number | null;
  pct_from_52wh: number | null;
  /** 20-session average traded value (₹ cr) — tile-size proxy; no mcap in DB. */
  at20_cr: number | null;
  stage: string | null;
}

export interface LiveMapPayload {
  tradeDate: string | null;
  rows: LiveMapRow[];
  /** Symbols on the static F&O list with no active stock row / no indicators. */
  missing: string[];
  fnoListAsOf: string;
}

export type PortalUniverseKind = "index" | "sector" | "preset" | "watchlist";

export interface PortalUniverseOption {
  kind: PortalUniverseKind;
  id: string;
  label: string;
  count: number | null;
}

export interface PortalUniverseOptions {
  indices: PortalUniverseOption[];
  sectors: PortalUniverseOption[];
  presets: PortalUniverseOption[];
}

export interface PortalSymbolRow {
  symbol: string;
  company_name: string;
  sector_name: string | null;
  close: number | null;
  ret_1d: number | null;
  rs_rank: number | null;
}

/** [date, adjClose, volume, rsRank|null] — compact tuple per session. */
export type PortalBar = [string, number, number, number | null];

export interface PortalChartPayload {
  symbol: string;
  company_name: string;
  sector_name: string | null;
  trade_date: string | null;
  close: number | null;
  ret_1d: number | null;
  ret_1w: number | null;
  ret_1m: number | null;
  ret_3m: number | null;
  rs_rank: number | null;
  rsi_14: number | null;
  pct_from_52wh: number | null;
  at20_cr: number | null;
  stage: string | null;
  bars: PortalBar[];
}
