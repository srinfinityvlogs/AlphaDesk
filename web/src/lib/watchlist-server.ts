import { query } from "./db";
import {
  WATCHLIST_MAX_SYMBOLS,
  WATCHLIST_NOTE_MAX,
  normalizeWatchSymbol,
  type WatchlistRow,
} from "./watchlist";

/**
 * Server-only data access for the Phase 7 personal watchlist (`watchlists`).
 *
 * A row is just a symbol + optional note. Quote/indicator columns are joined on read from the
 * latest stored EOD rows (never live quotes, never fabricated); missing joins come back null.
 */

export class WatchlistError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "WatchlistError";
    this.status = status;
  }
}

function isUndefinedTable(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "42P01";
}

const WATCHLIST_SELECT = `
  SELECT w.watchlist_id, w.symbol, w.note,
         to_char(w.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS created_at,
         s.company_name, s.sector_id, sec.name AS sector_name, s.series, s.is_active,
         dp.close::float8 AS close,
         i.ret_1d::float8 AS ret_1d,
         i.rsi_14::float8 AS rsi_14,
         i.rs_rank::float8 AS rs_rank,
         i.stage,
         i.pct_from_52wh::float8 AS pct_from_52wh,
         dp.trade_date::text AS trade_date,
         i.trade_date::text AS indicator_date
  FROM watchlists w
  LEFT JOIN stocks s ON s.symbol = w.symbol
  LEFT JOIN sectors sec ON sec.sector_id = s.sector_id
  LEFT JOIN LATERAL (
    SELECT trade_date, close
    FROM daily_prices d
    WHERE d.stock_id = s.stock_id
    ORDER BY d.trade_date DESC
    LIMIT 1
  ) dp ON TRUE
  LEFT JOIN LATERAL (
    SELECT trade_date, ret_1d, rsi_14, rs_rank, stage, pct_from_52wh
    FROM stock_indicators_daily si
    WHERE si.stock_id = s.stock_id
    ORDER BY si.trade_date DESC
    LIMIT 1
  ) i ON TRUE
`;

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toRow(raw: WatchlistRow): WatchlistRow {
  return {
    ...raw,
    watchlist_id: Number(raw.watchlist_id),
    sector_id: raw.sector_id !== null ? Number(raw.sector_id) : null,
    close: numOrNull(raw.close),
    ret_1d: numOrNull(raw.ret_1d),
    rsi_14: numOrNull(raw.rsi_14),
    rs_rank: numOrNull(raw.rs_rank),
    pct_from_52wh: numOrNull(raw.pct_from_52wh),
  };
}

function parseNoteInput(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new WatchlistError("Note must be text.");
  const note = raw.trim();
  if (note.length > WATCHLIST_NOTE_MAX) {
    throw new WatchlistError(`Note is too long (max ${WATCHLIST_NOTE_MAX} characters).`);
  }
  return note.length > 0 ? note : null;
}

function requireSymbol(raw: unknown): string {
  const symbol = normalizeWatchSymbol(raw);
  if (!symbol) {
    throw new WatchlistError("Enter a valid NSE symbol (letters, digits, & or -; up to 24 characters).");
  }
  return symbol;
}

export async function getWatchlist(): Promise<WatchlistRow[]> {
  const rows = await query<WatchlistRow>(
    `${WATCHLIST_SELECT} ORDER BY w.created_at DESC, w.watchlist_id DESC`,
  );
  return rows.map(toRow);
}

/** Symbols currently on the watchlist as an uppercase Set. Never throws on a missing table. */
export async function getWatchlistSymbolSet(): Promise<Set<string>> {
  try {
    const rows = await query<{ symbol: string }>(`SELECT symbol FROM watchlists`);
    return new Set(rows.map((r) => String(r.symbol).toUpperCase()));
  } catch (err) {
    if (isUndefinedTable(err)) return new Set();
    throw err;
  }
}

async function getWatchlistRow(symbol: string): Promise<WatchlistRow | null> {
  const rows = await query<WatchlistRow>(`${WATCHLIST_SELECT} WHERE w.symbol = $1 LIMIT 1`, [symbol]);
  return rows[0] ? toRow(rows[0]) : null;
}

/**
 * Add a symbol to the watchlist. Idempotent for the star toggle: if the symbol is already
 * tracked, its note is updated only when a note was supplied and `created` is false.
 * Rejects symbols that are not in the stored NSE equity master.
 */
export async function addWatchlistSymbol(input: {
  symbol: unknown;
  note?: unknown;
}): Promise<{ item: WatchlistRow; created: boolean }> {
  const symbol = requireSymbol(input.symbol);
  const noteProvided = input.note !== undefined;
  const note = parseNoteInput(input.note);

  const stockRows = await query<{ symbol: string }>(
    `SELECT symbol FROM stocks WHERE UPPER(symbol) = UPPER($1) LIMIT 1`,
    [symbol],
  );
  const canonical = stockRows[0]?.symbol;
  if (!canonical) {
    throw new WatchlistError(`"${symbol}" is not in the stored NSE equity master. Check the symbol.`, 400);
  }

  const existing = await query<{ watchlist_id: number; note: string | null }>(
    `SELECT watchlist_id, note FROM watchlists WHERE symbol = $1 LIMIT 1`,
    [canonical],
  );
  if (existing[0]) {
    if (noteProvided) {
      await query(`UPDATE watchlists SET note = $2 WHERE watchlist_id = $1`, [
        existing[0].watchlist_id,
        note,
      ]);
    }
    const item = await getWatchlistRow(canonical);
    if (!item) throw new WatchlistError("Could not read the watchlist row after updating it.", 500);
    return { item, created: false };
  }

  const countRows = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM watchlists`);
  if ((countRows[0]?.n ?? 0) >= WATCHLIST_MAX_SYMBOLS) {
    throw new WatchlistError(
      `Watchlist is full (${WATCHLIST_MAX_SYMBOLS} symbols). Remove a symbol before adding another.`,
      409,
    );
  }

  await query(`INSERT INTO watchlists (symbol, note, created_at) VALUES ($1, $2, NOW())`, [
    canonical,
    note,
  ]);
  const item = await getWatchlistRow(canonical);
  if (!item) throw new WatchlistError("Could not read the watchlist row after inserting it.", 500);
  return { item, created: true };
}

/** Replace a tracked symbol's note (use null/empty to clear it). Returns null if not tracked. */
export async function updateWatchlistNote(
  rawSymbol: unknown,
  rawNote: unknown,
): Promise<WatchlistRow | null> {
  const symbol = requireSymbol(rawSymbol);
  if (rawNote === undefined) throw new WatchlistError("Send a note (or null to clear it).");
  const note = parseNoteInput(rawNote);
  const updated = await query<{ watchlist_id: number }>(
    `UPDATE watchlists SET note = $2 WHERE symbol = $1 RETURNING watchlist_id`,
    [symbol, note],
  );
  if (!updated[0]) return null;
  return getWatchlistRow(symbol);
}

/** Remove a tracked symbol. Returns false when it was not on the watchlist. */
export async function removeWatchlistSymbol(rawSymbol: unknown): Promise<boolean> {
  const symbol = requireSymbol(rawSymbol);
  const removed = await query<{ watchlist_id: number }>(
    `DELETE FROM watchlists WHERE symbol = $1 RETURNING watchlist_id`,
    [symbol],
  );
  return Boolean(removed[0]);
}
