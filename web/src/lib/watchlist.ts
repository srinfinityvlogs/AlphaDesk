/**
 * Phase 7 personal watchlist — shared pure types and helpers.
 * Safe to import from both client components and server modules (no DB / Node imports).
 */

export const WATCHLIST_NOTE_MAX = 280;
export const WATCHLIST_MAX_SYMBOLS = 100;

const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&-]{0,23}$/;

/** One tracked symbol joined with the latest stored quote and indicators (EOD only). */
export interface WatchlistRow {
  watchlist_id: number;
  symbol: string;
  note: string | null;
  /** IST minute stamp, `YYYY-MM-DD HH24:MI`. */
  created_at: string;
  company_name: string | null;
  sector_id: number | null;
  sector_name: string | null;
  series: string | null;
  is_active: boolean | null;
  /** Latest stored raw close from daily_prices (not live). */
  close: number | null;
  ret_1d: number | null;
  rsi_14: number | null;
  rs_rank: number | null;
  stage: string | null;
  pct_from_52wh: number | null;
  trade_date: string | null;
  indicator_date: string | null;
}

/** Uppercase + validate an NSE symbol; returns null when it cannot be a symbol. */
export function normalizeWatchSymbol(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const symbol = raw.trim().toUpperCase();
  if (!SYMBOL_RE.test(symbol)) return null;
  return symbol;
}

export interface WatchlistSummary {
  tracked: number;
  advancing: number;
  declining: number;
  unchanged: number;
  noQuote: number;
  avgChangePct: number | null;
}

/** Small client-side summary of the tracked list from stored EOD quotes. */
export function summarizeWatchlist(items: WatchlistRow[]): WatchlistSummary {
  let advancing = 0;
  let declining = 0;
  let unchanged = 0;
  let noQuote = 0;
  const changes: number[] = [];
  for (const item of items) {
    if (item.ret_1d === null || item.ret_1d === undefined || Number.isNaN(Number(item.ret_1d))) {
      noQuote += 1;
      continue;
    }
    const v = Number(item.ret_1d);
    changes.push(v);
    if (v > 0) advancing += 1;
    else if (v < 0) declining += 1;
    else unchanged += 1;
  }
  const avgChangePct =
    changes.length > 0 ? changes.reduce((a, b) => a + b, 0) / changes.length : null;
  return {
    tracked: items.length,
    advancing,
    declining,
    unchanged,
    noQuote,
    avgChangePct,
  };
}
