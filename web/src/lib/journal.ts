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

/* --------------------------------------------------------------------------------------- */
/* Charges model + analytics (Wave A3)                                                      */
/* --------------------------------------------------------------------------------------- */

/**
 * Estimated round-trip charges for one closed journal trade.
 *
 * Journal entries carry no broker charges, so net P&L uses a documented
 * delivery-equity model (discount-broker style, NSE):
 * - Brokerage: 0.03% of turnover per side, capped at ₹20 per side
 *   (many brokers charge ₹0 on delivery; this is deliberately conservative).
 * - STT: 0.1% on both buy and sell (delivery rate).
 * - Exchange transaction charge: 0.00297% per side (NSE equity).
 * - SEBI turnover fee: 0.0001% per side.
 * - Stamp duty: 0.015% on the buy side only.
 * - DP charge: ₹15.34 flat on the sell side (delivery).
 * - GST: 18% on brokerage + exchange + SEBI charges.
 * Short trades are charged symmetrically (sell leg first, buy leg second);
 * stamp/DP follow the buy/sell leg respectively. This is an estimate for
 * expectancy maths, not a contract note.
 */
export interface JournalCharges {
  brokerage: number;
  stt: number;
  exchange: number;
  sebi: number;
  stamp: number;
  dp: number;
  gst: number;
  total: number;
}

export function estimateJournalCharges(e: JournalRow): JournalCharges | null {
  if (journalStatus(e) !== "CLOSED" || e.exit_price === null) return null;
  const qty = Number(e.quantity);
  const entryTurnover = Number(e.entry_price) * qty;
  const exitTurnover = Number(e.exit_price) * qty;
  const buyTurnover = e.direction === "SHORT" ? exitTurnover : entryTurnover;
  const sellTurnover = e.direction === "SHORT" ? entryTurnover : exitTurnover;
  const brokerage =
    Math.min(entryTurnover * 0.0003, 20) + Math.min(exitTurnover * 0.0003, 20);
  const stt = (entryTurnover + exitTurnover) * 0.001;
  const exchange = (entryTurnover + exitTurnover) * 0.0000297;
  const sebi = (entryTurnover + exitTurnover) * 0.000001;
  const stamp = buyTurnover * 0.00015;
  const dp = sellTurnover > 0 ? 15.34 : 0;
  const gst = (brokerage + exchange + sebi) * 0.18;
  const total = brokerage + stt + exchange + sebi + stamp + dp + gst;
  return { brokerage, stt, exchange, sebi, stamp, dp, gst, total };
}

export interface JournalTradeResult {
  entry: JournalRow;
  exitDate: string;
  grossPnl: number;
  charges: number;
  netPnl: number;
  pnlPct: number | null;
  rMultiple: number | null;
}

export interface JournalSetupStat {
  setup: string;
  trades: number;
  wins: number;
  winRate: number | null;
  pnl: number;
  expectancy: number;
  avgR: number | null;
}

export interface JournalAnalytics {
  closedTrades: number;
  wins: number;
  losses: number;
  flats: number;
  winRate: number | null;
  grossPnl: number;
  totalCharges: number;
  netPnl: number;
  /** P&L on the basis selected by `net` (net of estimated charges, or gross). */
  pnl: number;
  avgWin: number | null;
  avgLoss: number | null;
  /** Mean P&L per closed trade on the selected basis. */
  expectancy: number | null;
  /** Gross wins ÷ gross losses (absolute), selected basis; null with no losses. */
  profitFactor: number | null;
  avgR: number | null;
  best: JournalTradeResult | null;
  worst: JournalTradeResult | null;
  /** Largest peak-to-trough fall of the cumulative P&L curve (₹, positive). */
  maxDrawdown: number;
  maxDrawdownPctOfPeak: number | null;
  /** Cumulative P&L by exit date, oldest first, selected basis. */
  equityCurve: Array<{ date: string; cumPnl: number; drawdown: number }>;
  /** Realized P&L summed per exit date, selected basis. */
  dailyPnl: Array<{ date: string; pnl: number; trades: number }>;
  setups: JournalSetupStat[];
  results: JournalTradeResult[];
}

export function computeJournalAnalytics(entries: JournalRow[], net: boolean): JournalAnalytics {
  const results: JournalTradeResult[] = [];
  for (const e of entries) {
    if (journalStatus(e) !== "CLOSED" || e.exit_date === null) continue;
    const m = computeJournalMetrics(e);
    if (m.pnl_abs === null) continue;
    const charges = estimateJournalCharges(e)?.total ?? 0;
    results.push({
      entry: e,
      exitDate: e.exit_date,
      grossPnl: m.pnl_abs,
      charges,
      netPnl: m.pnl_abs - charges,
      pnlPct: m.pnl_pct,
      rMultiple: m.r_multiple,
    });
  }
  results.sort((a, b) => a.exitDate.localeCompare(b.exitDate) || a.entry.entry_id - b.entry.entry_id);
  const pick = (r: JournalTradeResult) => (net ? r.netPnl : r.grossPnl);

  let wins = 0;
  let losses = 0;
  let flats = 0;
  let winSum = 0;
  let lossSum = 0;
  let grossPnl = 0;
  let totalCharges = 0;
  let rSum = 0;
  let rCount = 0;
  let best: JournalTradeResult | null = null;
  let worst: JournalTradeResult | null = null;
  const daily = new Map<string, { pnl: number; trades: number }>();
  const setupMap = new Map<string, { trades: number; wins: number; pnl: number; rSum: number; rCount: number }>();

  for (const r of results) {
    const pnl = pick(r);
    grossPnl += r.grossPnl;
    totalCharges += r.charges;
    if (pnl > 0) {
      wins += 1;
      winSum += pnl;
    } else if (pnl < 0) {
      losses += 1;
      lossSum += pnl;
    } else {
      flats += 1;
    }
    if (r.rMultiple !== null) {
      rSum += r.rMultiple;
      rCount += 1;
    }
    if (!best || pnl > pick(best)) best = r;
    if (!worst || pnl < pick(worst)) worst = r;
    const d = daily.get(r.exitDate) ?? { pnl: 0, trades: 0 };
    d.pnl += pnl;
    d.trades += 1;
    daily.set(r.exitDate, d);
    const setup = r.entry.setup?.trim() || "No setup recorded";
    const s = setupMap.get(setup) ?? { trades: 0, wins: 0, pnl: 0, rSum: 0, rCount: 0 };
    s.trades += 1;
    if (pnl > 0) s.wins += 1;
    s.pnl += pnl;
    if (r.rMultiple !== null) {
      s.rSum += r.rMultiple;
      s.rCount += 1;
    }
    setupMap.set(setup, s);
  }

  const dailyPnl = [...daily.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, v]) => ({ date, pnl: v.pnl, trades: v.trades }));

  let cum = 0;
  let peak = 0;
  let maxDrawdown = 0;
  let peakAtMaxDd = 0;
  const equityCurve = dailyPnl.map((d) => {
    cum += d.pnl;
    if (cum > peak) peak = cum;
    const drawdown = peak - cum;
    if (drawdown > maxDrawdown) {
      maxDrawdown = drawdown;
      peakAtMaxDd = peak;
    }
    return { date: d.date, cumPnl: cum, drawdown };
  });

  const decisive = wins + losses;
  const pnl = net ? grossPnl - totalCharges : grossPnl;
  return {
    closedTrades: results.length,
    wins,
    losses,
    flats,
    winRate: decisive > 0 ? wins / decisive : null,
    grossPnl,
    totalCharges,
    netPnl: grossPnl - totalCharges,
    pnl,
    avgWin: wins > 0 ? winSum / wins : null,
    avgLoss: losses > 0 ? lossSum / losses : null,
    expectancy: results.length > 0 ? pnl / results.length : null,
    profitFactor: losses > 0 && lossSum < 0 ? winSum / Math.abs(lossSum) : null,
    avgR: rCount > 0 ? rSum / rCount : null,
    best,
    worst,
    maxDrawdown,
    maxDrawdownPctOfPeak: peakAtMaxDd > 0 ? (maxDrawdown / peakAtMaxDd) * 100 : null,
    equityCurve,
    dailyPnl,
    setups: [...setupMap.entries()]
      .map(([setup, s]) => ({
        setup,
        trades: s.trades,
        wins: s.wins,
        winRate: s.trades > 0 ? s.wins / s.trades : null,
        pnl: s.pnl,
        expectancy: s.pnl / s.trades,
        avgR: s.rCount > 0 ? s.rSum / s.rCount : null,
      }))
      .sort((a, b) => b.pnl - a.pnl),
    results,
  };
}

/** Position-size maths for the calculator (pure, client-side). */
export function positionSize(input: {
  capital: number;
  riskPct: number;
  entry: number;
  stop: number;
}): { qty: number; riskPerShare: number; riskRupees: number; positionValue: number; pctOfCapital: number } | null {
  const { capital, riskPct, entry, stop } = input;
  if (!(capital > 0) || !(riskPct > 0) || !(entry > 0) || !(stop > 0)) return null;
  const riskPerShare = Math.abs(entry - stop);
  if (riskPerShare <= 0) return null;
  const riskBudget = (capital * riskPct) / 100;
  const qty = Math.floor(riskBudget / riskPerShare);
  if (qty < 1) return { qty: 0, riskPerShare, riskRupees: 0, positionValue: 0, pctOfCapital: 0 };
  const positionValue = qty * entry;
  return {
    qty,
    riskPerShare,
    riskRupees: qty * riskPerShare,
    positionValue,
    pctOfCapital: (positionValue / capital) * 100,
  };
}
