/**
 * Phase 7 optional personal trading journal — shared pure types and calculations.
 * Safe to import from both client components and server modules (no DB / Node imports).
 *
 * The journal is manual: no broker connection, no orders, no live prices. P&L is Calculated
 * on read from the stored entry/exit fields (closed trades) or the latest stored EOD close
 * (open trades, clearly labelled "unrealized at last close").
 */

export type JournalDirection = "LONG" | "SHORT";
export type JournalStatus = "OPEN" | "CLOSED";

export const JOURNAL_NOTE_MAX = 2000;
export const JOURNAL_SETUP_MAX = 80;
export const JOURNAL_MAX_QUANTITY = 100_000_000;
export const JOURNAL_MAX_PRICE = 1_000_000;
export const JOURNAL_DIRECTIONS: JournalDirection[] = ["LONG", "SHORT"];

/** Common setups shown as suggestions in the form (free text up to 80 chars is allowed). */
export const JOURNAL_SETUP_SUGGESTIONS = [
  "Breakout",
  "Pullback to 20 EMA",
  "VCP",
  "Earnings gap",
  "Range reversal",
  "Base breakout",
  "Trend continuation",
];

/** One journal row joined with the stock name and latest stored close (for open trades). */
export interface JournalRow {
  entry_id: number;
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
  /** IST minute stamp, `YYYY-MM-DD HH24:MI`. */
  created_at: string;
  updated_at: string;
  company_name: string | null;
  /** Latest stored raw close from daily_prices; never live. */
  last_close: number | null;
  last_close_date: string | null;
}

export function journalStatus(e: Pick<JournalRow, "exit_date" | "exit_price">): JournalStatus {
  return e.exit_date !== null && e.exit_price !== null ? "CLOSED" : "OPEN";
}

export interface JournalMetrics {
  status: JournalStatus;
  /** Price used to mark the position: exit price (closed) or last stored close (open). */
  price_used: number | null;
  price_date: string | null;
  basis: "realized" | "unrealized" | null;
  pnl_abs: number | null;
  pnl_pct: number | null;
  /** P&L per share divided by planned risk per share (|entry − stop|), when a stop is set. */
  r_multiple: number | null;
  /** Planned reward / risk from entry, target and stop (display only). */
  risk_reward: number | null;
}

/**
 * Calculate P&L for one journal entry.
 * Closed: (exit − entry) × qty × direction sign. Open: same formula with the latest stored close
 * so the value is explicitly unrealized and stale by at most one EOD session.
 */
export function computeJournalMetrics(e: JournalRow): JournalMetrics {
  const status = journalStatus(e);
  const sign = e.direction === "SHORT" ? -1 : 1;
  const entry = Number(e.entry_price);
  const qty = Number(e.quantity);

  let priceUsed: number | null = null;
  let priceDate: string | null = null;
  let basis: "realized" | "unrealized" | null = null;
  if (status === "CLOSED" && e.exit_price !== null) {
    priceUsed = Number(e.exit_price);
    priceDate = e.exit_date;
    basis = "realized";
  } else if (e.last_close !== null && e.last_close !== undefined) {
    priceUsed = Number(e.last_close);
    priceDate = e.last_close_date;
    basis = "unrealized";
  }

  let pnlPct: number | null = null;
  let pnlAbs: number | null = null;
  let rMultiple: number | null = null;
  if (priceUsed !== null && Number.isFinite(priceUsed) && entry > 0) {
    pnlPct = (priceUsed / entry - 1) * 100 * sign;
    if (Number.isFinite(qty) && qty > 0) {
      pnlAbs = (priceUsed - entry) * qty * sign;
    }
    if (e.stop_price !== null && e.stop_price !== undefined) {
      const risk = Math.abs(entry - Number(e.stop_price));
      if (risk > 0) rMultiple = ((priceUsed - entry) * sign) / risk;
    }
  }

  let riskReward: number | null = null;
  if (
    e.stop_price !== null &&
    e.stop_price !== undefined &&
    e.target_price !== null &&
    e.target_price !== undefined
  ) {
    const risk = Math.abs(entry - Number(e.stop_price));
    const reward = Math.abs(Number(e.target_price) - entry);
    if (risk > 0) riskReward = reward / risk;
  }

  return {
    status,
    price_used: priceUsed,
    price_date: priceDate,
    basis,
    pnl_abs: pnlAbs,
    pnl_pct: pnlPct,
    r_multiple: rMultiple,
    risk_reward: riskReward,
  };
}

export interface JournalSummary {
  total: number;
  open: number;
  closed: number;
  wins: number;
  losses: number;
  /** Wins ÷ closed entries with a computable return, 0–1, or null when nothing is closed. */
  winRate: number | null;
  /** Sum of realized P&L across closed entries (all entries carry a quantity). */
  realizedPnl: number | null;
  /** Sum of unrealized P&L on open entries marked at each latest stored close. */
  unrealizedPnl: number | null;
  /** Open entries that have no stored close yet. */
  openUnpriced: number;
}

export function summarizeJournal(entries: JournalRow[]): JournalSummary {
  let open = 0;
  let closed = 0;
  let wins = 0;
  let losses = 0;
  let realized = 0;
  let unrealized = 0;
  let openUnpriced = 0;
  for (const e of entries) {
    const m = computeJournalMetrics(e);
    if (m.status === "CLOSED") {
      closed += 1;
      if (m.pnl_abs !== null) realized += m.pnl_abs;
      if (m.pnl_pct !== null) {
        if (m.pnl_pct > 0) wins += 1;
        else if (m.pnl_pct < 0) losses += 1;
      }
    } else {
      open += 1;
      if (m.pnl_abs !== null) unrealized += m.pnl_abs;
      else openUnpriced += 1;
    }
  }
  const decisive = wins + losses;
  return {
    total: entries.length,
    open,
    closed,
    wins,
    losses,
    winRate: decisive > 0 ? wins / decisive : null,
    realizedPnl: closed > 0 ? realized : null,
    unrealizedPnl: open > 0 ? unrealized : null,
    openUnpriced,
  };
}

/** Format a signed rupee amount in Indian digit grouping, e.g. `+₹1,234.50`. */
export function fmtSignedInr(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
  const n = Number(val);
  const abs = Math.abs(n).toLocaleString("en-IN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  if (n > 0) return `+₹${abs}`;
  if (n < 0) return `-₹${abs}`;
  return `₹${abs}`;
}
