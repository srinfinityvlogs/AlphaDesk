import { query } from "./db";
import {
  JOURNAL_MAX_PRICE,
  JOURNAL_MAX_QUANTITY,
  JOURNAL_NOTE_MAX,
  JOURNAL_SETUP_MAX,
  type JournalDirection,
  type JournalRow,
} from "./journal";
import { normalizeWatchSymbol } from "./watchlist";

/**
 * Server-only data access and validation for the Phase 7 personal trading journal.
 *
 * Every row is hand-entered by the owner. No broker connection, no orders and no live prices:
 * open positions are marked against the latest stored EOD close solely for display.
 */

export class JournalError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "JournalError";
    this.status = status;
  }
}

const JOURNAL_SELECT = `
  SELECT j.entry_id, j.symbol, j.direction,
         j.entry_date::text AS entry_date, j.entry_price::float8 AS entry_price, j.quantity,
         j.exit_date::text AS exit_date, j.exit_price::float8 AS exit_price,
         j.stop_price::float8 AS stop_price, j.target_price::float8 AS target_price,
         j.setup, j.notes,
         to_char(j.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS created_at,
         to_char(j.updated_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS updated_at,
         s.company_name,
         dp.close::float8 AS last_close,
         dp.trade_date::text AS last_close_date
  FROM journal_entries j
  LEFT JOIN stocks s ON s.symbol = j.symbol
  LEFT JOIN LATERAL (
    SELECT close, trade_date
    FROM daily_prices d
    WHERE d.stock_id = s.stock_id
    ORDER BY d.trade_date DESC
    LIMIT 1
  ) dp ON TRUE
`;

const PATCHABLE_KEYS = [
  "symbol",
  "direction",
  "entry_date",
  "entry_price",
  "quantity",
  "exit_date",
  "exit_price",
  "stop_price",
  "target_price",
  "setup",
  "notes",
] as const;

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toRow(raw: JournalRow): JournalRow {
  return {
    ...raw,
    entry_id: Number(raw.entry_id),
    direction: raw.direction === "SHORT" ? "SHORT" : "LONG",
    entry_price: Number(raw.entry_price),
    quantity: Number(raw.quantity),
    exit_price: numOrNull(raw.exit_price),
    stop_price: numOrNull(raw.stop_price),
    target_price: numOrNull(raw.target_price),
    last_close: numOrNull(raw.last_close),
    company_name: raw.company_name ?? null,
  };
}

export function todayIst(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

function parseSymbol(raw: unknown): string {
  const symbol = normalizeWatchSymbol(raw);
  if (!symbol) {
    throw new JournalError("Enter a valid NSE symbol (letters, digits, & or -; up to 24 characters).");
  }
  return symbol;
}

async function resolveStockSymbol(symbol: string): Promise<string> {
  const rows = await query<{ symbol: string }>(
    `SELECT symbol FROM stocks WHERE UPPER(symbol) = UPPER($1) LIMIT 1`,
    [symbol],
  );
  const canonical = rows[0]?.symbol;
  if (!canonical) {
    throw new JournalError(`"${symbol}" is not in the stored NSE equity master. Check the symbol.`);
  }
  return canonical;
}

function parseDirection(raw: unknown): JournalDirection {
  const value = String(raw ?? "").trim().toUpperCase();
  if (value !== "LONG" && value !== "SHORT") {
    throw new JournalError("Direction must be LONG or SHORT.");
  }
  return value;
}

function isBlank(raw: unknown): boolean {
  return raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "");
}

function parseDate(raw: unknown, label: string, opts: { allowNull?: boolean } = {}): string | null {
  if (isBlank(raw)) {
    if (opts.allowNull) return null;
    throw new JournalError(`${label} is required (YYYY-MM-DD).`);
  }
  if (typeof raw !== "string") throw new JournalError(`${label} must be a date in YYYY-MM-DD format.`);
  const s = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new JournalError(`${label} must be a date in YYYY-MM-DD format.`);
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
    throw new JournalError(`${label} is not a real calendar date.`);
  }
  return s;
}

function parsePrice(raw: unknown, label: string, opts: { allowNull?: boolean } = {}): number | null {
  if (isBlank(raw)) {
    if (opts.allowNull) return null;
    throw new JournalError(`${label} is required.`);
  }
  if (typeof raw === "boolean" || typeof raw === "object") {
    throw new JournalError(`${label} must be a number.`);
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new JournalError(`${label} must be a number.`);
  if (n <= 0) throw new JournalError(`${label} must be greater than zero.`);
  if (n > JOURNAL_MAX_PRICE) {
    throw new JournalError(`${label} looks too large (max ₹${JOURNAL_MAX_PRICE.toLocaleString("en-IN")}).`);
  }
  return Math.round(n * 10000) / 10000;
}

function parseQuantity(raw: unknown): number {
  if (isBlank(raw)) throw new JournalError("Quantity is required.");
  if (typeof raw === "boolean" || typeof raw === "object") {
    throw new JournalError("Quantity must be a whole number.");
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    throw new JournalError("Quantity must be a whole number of shares.");
  }
  if (n < 1) throw new JournalError("Quantity must be at least 1.");
  if (n > JOURNAL_MAX_QUANTITY) {
    throw new JournalError(`Quantity looks too large (max ${JOURNAL_MAX_QUANTITY.toLocaleString("en-IN")}).`);
  }
  return n;
}

function parseOptionalText(raw: unknown, label: string, max: number): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (s.length > max) throw new JournalError(`${label} is too long (max ${max} characters).`);
  return s;
}

interface JournalFields {
  symbol: string;
  direction: JournalDirection;
  entry_date: string;
  entry_price: number;
  quantity: number;
  exit_date: string | null;
  exit_price: number | null;
  stop_price: number | null;
  target_price: number | null;
  setup: string | null;
  notes: string | null;
}

/** Cross-field rules applied to the merged record on both create and update. */
function validateConsistency(fields: JournalFields): void {
  const today = todayIst();
  if (fields.entry_date > today) throw new JournalError("Entry date cannot be in the future (IST).");
  const hasExitDate = fields.exit_date !== null;
  const hasExitPrice = fields.exit_price !== null;
  if (hasExitDate !== hasExitPrice) {
    throw new JournalError("Enter both exit date and exit price, or leave both blank for an open trade.");
  }
  if (fields.exit_date !== null) {
    if (fields.exit_date < fields.entry_date) {
      throw new JournalError("Exit date cannot be before the entry date.");
    }
    if (fields.exit_date > today) throw new JournalError("Exit date cannot be in the future (IST).");
  }
}

function asObject(input: unknown): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new JournalError("Send a JSON object with the journal fields.");
  }
  return input as Record<string, unknown>;
}

export async function listJournalEntries(): Promise<JournalRow[]> {
  const rows = await query<JournalRow>(
    `${JOURNAL_SELECT} ORDER BY j.entry_date DESC, j.entry_id DESC`,
  );
  return rows.map(toRow);
}

export async function getJournalEntry(entryId: number): Promise<JournalRow | null> {
  if (!Number.isInteger(entryId) || entryId < 1) return null;
  const rows = await query<JournalRow>(`${JOURNAL_SELECT} WHERE j.entry_id = $1 LIMIT 1`, [entryId]);
  return rows[0] ? toRow(rows[0]) : null;
}

export async function createJournalEntry(input: unknown): Promise<JournalRow> {
  const body = asObject(input);
  const symbol = await resolveStockSymbol(parseSymbol(body.symbol));
  const fields: JournalFields = {
    symbol,
    direction: parseDirection(body.direction),
    entry_date: parseDate(body.entry_date, "Entry date") as string,
    entry_price: parsePrice(body.entry_price, "Entry price") as number,
    quantity: parseQuantity(body.quantity),
    exit_date: parseDate(body.exit_date, "Exit date", { allowNull: true }),
    exit_price: parsePrice(body.exit_price, "Exit price", { allowNull: true }),
    stop_price: parsePrice(body.stop_price, "Stop price", { allowNull: true }),
    target_price: parsePrice(body.target_price, "Target price", { allowNull: true }),
    setup: parseOptionalText(body.setup, "Setup", JOURNAL_SETUP_MAX),
    notes: parseOptionalText(body.notes, "Notes", JOURNAL_NOTE_MAX),
  };
  validateConsistency(fields);

  const inserted = await query<{ entry_id: number }>(
    `INSERT INTO journal_entries
       (symbol, direction, entry_date, entry_price, quantity, exit_date, exit_price,
        stop_price, target_price, setup, notes, created_at, updated_at)
     VALUES ($1, $2, $3::date, $4, $5, $6::date, $7, $8, $9, $10, $11, NOW(), NOW())
     RETURNING entry_id`,
    [
      fields.symbol,
      fields.direction,
      fields.entry_date,
      fields.entry_price,
      fields.quantity,
      fields.exit_date,
      fields.exit_price,
      fields.stop_price,
      fields.target_price,
      fields.setup,
      fields.notes,
    ],
  );
  const row = await getJournalEntry(Number(inserted[0]?.entry_id));
  if (!row) throw new JournalError("Could not read the journal entry after inserting it.", 500);
  return row;
}

export async function updateJournalEntry(entryId: number, input: unknown): Promise<JournalRow | null> {
  const existing = await getJournalEntry(entryId);
  if (!existing) return null;
  const body = asObject(input);
  const provided = PATCHABLE_KEYS.filter((key) => Object.prototype.hasOwnProperty.call(body, key));
  if (provided.length === 0) throw new JournalError("No journal fields were provided to update.");

  const merged: JournalFields = {
    symbol:
      "symbol" in body
        ? await resolveStockSymbol(parseSymbol(body.symbol))
        : existing.symbol,
    direction: "direction" in body ? parseDirection(body.direction) : existing.direction,
    entry_date:
      "entry_date" in body
        ? (parseDate(body.entry_date, "Entry date") as string)
        : existing.entry_date,
    entry_price:
      "entry_price" in body
        ? (parsePrice(body.entry_price, "Entry price") as number)
        : existing.entry_price,
    quantity: "quantity" in body ? parseQuantity(body.quantity) : existing.quantity,
    exit_date:
      "exit_date" in body
        ? parseDate(body.exit_date, "Exit date", { allowNull: true })
        : existing.exit_date,
    exit_price:
      "exit_price" in body
        ? parsePrice(body.exit_price, "Exit price", { allowNull: true })
        : existing.exit_price,
    stop_price:
      "stop_price" in body
        ? parsePrice(body.stop_price, "Stop price", { allowNull: true })
        : existing.stop_price,
    target_price:
      "target_price" in body
        ? parsePrice(body.target_price, "Target price", { allowNull: true })
        : existing.target_price,
    setup:
      "setup" in body ? parseOptionalText(body.setup, "Setup", JOURNAL_SETUP_MAX) : existing.setup,
    notes:
      "notes" in body ? parseOptionalText(body.notes, "Notes", JOURNAL_NOTE_MAX) : existing.notes,
  };
  validateConsistency(merged);

  await query(
    `UPDATE journal_entries
     SET symbol = $2, direction = $3, entry_date = $4::date, entry_price = $5, quantity = $6,
         exit_date = $7::date, exit_price = $8, stop_price = $9, target_price = $10,
         setup = $11, notes = $12, updated_at = NOW()
     WHERE entry_id = $1`,
    [
      entryId,
      merged.symbol,
      merged.direction,
      merged.entry_date,
      merged.entry_price,
      merged.quantity,
      merged.exit_date,
      merged.exit_price,
      merged.stop_price,
      merged.target_price,
      merged.setup,
      merged.notes,
    ],
  );
  return getJournalEntry(entryId);
}

export async function deleteJournalEntry(entryId: number): Promise<boolean> {
  if (!Number.isInteger(entryId) || entryId < 1) return false;
  const removed = await query<{ entry_id: number }>(
    `DELETE FROM journal_entries WHERE entry_id = $1 RETURNING entry_id`,
    [entryId],
  );
  return Boolean(removed[0]);
}
