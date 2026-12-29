/**
 * Phase 4 Institutional Flows (flow_v1.0) — shared types and pure helpers.
 * Safe to import from client components (no database or Node-only imports).
 */

export const FLOW_FORMULA_VERSION = "flow_v1.0";
export const FPI_CUM_WINDOW = 12;
export const FPI_BACKTEST_THRESHOLD_CR = 1000;

export const FPI_SECTOR_NAMES: string[] = [
  "Automobile and Auto Components",
  "Capital Goods",
  "Chemicals",
  "Construction",
  "Construction Materials",
  "Consumer Durables",
  "Consumer Services",
  "Diversified",
  "Fast Moving Consumer Goods",
  "Financial Services",
  "Forest Materials",
  "Healthcare",
  "Information Technology",
  "Media, Entertainment & Publication",
  "Metals & Mining",
  "Oil, Gas & Consumable Fuels",
  "Power",
  "Realty",
  "Services",
  "Telecommunication",
  "Textiles",
  "Utilities",
  "Sovereign",
];

/** NSDL sector -> official Nifty sectoral index used for the empirical backtest (12 of 23). */
export const FPI_BACKTEST_INDEX_MAP: Record<string, string> = {
  "Automobile and Auto Components": "NIFTY_AUTO",
  Chemicals: "NIFTY_CHEMICALS",
  "Construction Materials": "NIFTY_CEMENT",
  "Consumer Durables": "NIFTY_CONSUMER_DURABLES",
  "Fast Moving Consumer Goods": "NIFTY_FMCG",
  "Financial Services": "NIFTY_FINANCIAL_SERVICES",
  Healthcare: "NIFTY_HEALTHCARE_INDEX",
  "Information Technology": "NIFTY_IT",
  "Media, Entertainment & Publication": "NIFTY_MEDIA",
  "Metals & Mining": "NIFTY_METAL",
  "Oil, Gas & Consumable Fuels": "NIFTY_OIL_GAS",
  Realty: "NIFTY_REALTY",
};

export type CashCategory = "FII" | "DII";
export type CashMetric = "FII" | "DII" | "NET";
export type ChartGranularity = "daily" | "monthly";
export type ChartRange = "1M" | "3M" | "6M";

export interface CashFlowDay {
  date: string;
  fii_buy: number | null;
  fii_sell: number | null;
  fii_net: number | null;
  dii_buy: number | null;
  dii_sell: number | null;
  dii_net: number | null;
  combined_net: number | null;
  provisional: boolean;
}

export interface CashStreak {
  category: CashCategory;
  direction: 1 | -1 | 0;
  length: number;
  since: string | null;
  latest_date: string | null;
  latest_net: number | null;
}

export interface CashSegmentPayload {
  key: string;
  label: string;
  note: string;
  days: CashFlowDay[];
  streaks: { fii: CashStreak; dii: CashStreak };
  latest: CashFlowDay | null;
  first_date: string | null;
  last_date: string | null;
}

export interface CashPayload {
  segments: CashSegmentPayload[];
  primary: string | null;
  expected_session: string | null;
  upstox_configured: boolean;
}

export interface FpiPeriodOption {
  period_end: string;
  period_start: string;
  sectors: number;
  total_net_equity_cr: number | null;
  total_net_total_cr: number | null;
  total_auc_total_cr: number | null;
}

export interface FpiSectorRow {
  sector_name: string;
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
  prev_net_equity_cr: number | null;
  mapped_index: string | null;
}

export interface FpiAggregateRow {
  sector_name: string;
  net_equity_cr: number | null;
  net_debt_cr: number | null;
  net_hybrid_cr: number | null;
  net_total_cr: number | null;
  auc_equity_cr: number | null;
  auc_debt_cr: number | null;
  auc_hybrid_cr: number | null;
  auc_total_cr: number | null;
}

export interface FpiSelectedPeriod {
  period_start: string | null;
  period_end: string;
  sectors: FpiSectorRow[];
  others: FpiAggregateRow | null;
  total: FpiAggregateRow | null;
}

export interface FpiHeatmap {
  periods: Array<{ period_end: string; period_start: string }>;
  rows: Array<{ sector_name: string; values: Array<number | null> }>;
}

export interface FpiBacktestRow {
  signal: "BUY" | "SELL";
  horizon: "SAME" | "NEXT";
  as_of_period_end: string | null;
  threshold_cr: number;
  observations: number;
  fortnights: number;
  mapped_sectors: number;
  avg_sector_return_pct: number | null;
  avg_benchmark_return_pct: number | null;
  avg_excess_return_pct: number | null;
  hit_rate_pct: number | null;
  formula_version: string;
}

export interface FpiSectorPayload {
  periods: FpiPeriodOption[];
  selected_period_end: string | null;
  selected: FpiSelectedPeriod | null;
  heatmap: FpiHeatmap;
  backtest: FpiBacktestRow[];
  mapped_sectors: string[];
  unmapped_sectors: string[];
  backtest_threshold_cr: number;
  cum_window: number;
}

/* ---------------------------------------------------------------------------------------
 * Cash helpers
 * ------------------------------------------------------------------------------------- */

export function computeCashStreak(days: CashFlowDay[], category: CashCategory): CashStreak {
  const key = category === "FII" ? "fii_net" : "dii_net";
  const withVal = [...days].reverse().filter((d) => d[key] !== null);
  const latest = withVal[0] ?? null;
  let direction: 1 | -1 | 0 = 0;
  let length = 0;
  let since: string | null = null;
  for (const d of withVal) {
    const v = d[key] as number;
    if (v === 0) break;
    const s: 1 | -1 = v > 0 ? 1 : -1;
    if (direction === 0) {
      direction = s;
      length = 1;
      since = d.date;
    } else if (s === direction) {
      length += 1;
      since = d.date;
    } else {
      break;
    }
  }
  return {
    category,
    direction: length === 0 ? 0 : direction,
    length,
    since,
    latest_date: latest?.date ?? null,
    latest_net: latest ? (latest[key] as number) : null,
  };
}

export function cashRangeDays(granularity: ChartGranularity, range: ChartRange): number | null {
  if (granularity === "monthly") {
    return range === "1M" ? 35 : range === "3M" ? 95 : 185;
  }
  return range === "1M" ? 30 : range === "3M" ? 90 : 182;
}

function shiftIsoDate(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function monthLabel(ym: string): string {
  const [y, m] = ym.split("-");
  const name = MONTH_NAMES[Number(m) - 1] ?? m;
  return `${name} ${y}`;
}

export interface CashChartDatum {
  key: string;
  label: string;
  fullLabel: string;
  value: number | null;
  partial?: boolean;
  fii_net: number | null;
  dii_net: number | null;
  combined_net: number | null;
  fii_buy?: number | null;
  fii_sell?: number | null;
  dii_buy?: number | null;
  dii_sell?: number | null;
  sessions?: number;
}

function addNums(vals: Array<number | null>): number | null {
  const nums = vals.filter((v): v is number => v !== null && !Number.isNaN(v));
  if (nums.length === 0) return null;
  return Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100;
}

/** Build chart series for the selected granularity/range. Data is ascending by date. */
export function buildCashChartData(
  days: CashFlowDay[],
  granularity: ChartGranularity,
  range: ChartRange,
): CashChartDatum[] {
  if (days.length === 0) return [];
  const latest = days[days.length - 1].date;
  const span = cashRangeDays(granularity, range);
  const cutoff = span === null ? null : shiftIsoDate(latest, -span);
  const filtered = cutoff ? days.filter((d) => d.date >= cutoff) : days;

  if (granularity === "daily") {
    return filtered.map((d) => ({
      key: d.date,
      label: d.date.slice(8, 10),
      fullLabel: d.date,
      value: d.combined_net,
      fii_net: d.fii_net,
      dii_net: d.dii_net,
      combined_net: d.combined_net,
      fii_buy: d.fii_buy,
      fii_sell: d.fii_sell,
      dii_buy: d.dii_buy,
      dii_sell: d.dii_sell,
      sessions: 1,
    }));
  }

  const byMonth = new Map<string, CashFlowDay[]>();
  for (const d of filtered) {
    const ym = d.date.slice(0, 7);
    const arr = byMonth.get(ym) ?? [];
    arr.push(d);
    byMonth.set(ym, arr);
  }
  const latestMonth = latest.slice(0, 7);
  const out: CashChartDatum[] = [];
  for (const ym of Array.from(byMonth.keys()).sort()) {
    const rows = byMonth.get(ym) ?? [];
    const partial = ym === latestMonth;
    out.push({
      key: ym,
      label: `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1] ?? ym.slice(5, 7)} ’${ym.slice(2, 4)}`,
      fullLabel: partial ? `${monthLabel(ym)} · month-to-date through ${latest.slice(8, 10)} ${MONTH_NAMES[Number(latest.slice(5, 7)) - 1]}` : monthLabel(ym),
      value: addNums(rows.map((r) => r.combined_net)),
      fii_net: addNums(rows.map((r) => r.fii_net)),
      dii_net: addNums(rows.map((r) => r.dii_net)),
      combined_net: addNums(rows.map((r) => r.combined_net)),
      fii_buy: addNums(rows.map((r) => r.fii_buy)),
      fii_sell: addNums(rows.map((r) => r.fii_sell)),
      dii_buy: addNums(rows.map((r) => r.dii_buy)),
      dii_sell: addNums(rows.map((r) => r.dii_sell)),
      partial,
      sessions: rows.length,
    });
  }
  return out;
}

export function cashMetricValue(d: CashChartDatum, metric: CashMetric): number | null {
  if (metric === "FII") return d.fii_net;
  if (metric === "DII") return d.dii_net;
  return d.combined_net;
}

/* ---------------------------------------------------------------------------------------
 * NSDL FPI sector helpers
 * ------------------------------------------------------------------------------------- */

export interface FpiTurnaround {
  sector_name: string;
  prev: number;
  latest: number;
}

/** Sectors whose net equity flow flipped sign versus the immediately preceding stored fortnight. */
export function fpiTurnarounds(sectors: FpiSectorRow[]): FpiTurnaround[] {
  const out: FpiTurnaround[] = [];
  for (const s of sectors) {
    const prev = s.prev_net_equity_cr;
    const cur = s.net_equity_cr;
    if (prev === null || cur === null || prev === 0 || cur === 0) continue;
    if (Math.sign(prev) !== Math.sign(cur)) {
      out.push({ sector_name: s.sector_name, prev, latest: cur });
    }
  }
  return out.sort((a, b) => Math.abs(b.latest) - Math.abs(a.latest));
}

export interface FpiRun {
  sector_name: string;
  direction: 1 | -1;
  length: number;
  latest_net: number | null;
}

export function fpiLongestRuns(sectors: FpiSectorRow[], limit = 6): FpiRun[] {
  const runs: FpiRun[] = [];
  for (const s of sectors) {
    const len = s.equity_streak_len ?? 0;
    const dir = s.equity_streak_dir ?? 0;
    if (len > 0 && (dir === 1 || dir === -1)) {
      runs.push({ sector_name: s.sector_name, direction: dir, length: len, latest_net: s.net_equity_cr });
    }
  }
  return runs
    .sort((a, b) => b.length - a.length || Math.abs(b.latest_net ?? 0) - Math.abs(a.latest_net ?? 0))
    .slice(0, limit);
}

export interface FpiSixMonthLeaders {
  bought: Array<{ sector_name: string; cum_net_cr: number }>;
  sold: Array<{ sector_name: string; cum_net_cr: number }>;
  completeCount: number;
}

/** Top / bottom sectors by trailing-12-fortnight (≈6 month) cumulative net equity flow. */
export function fpiSixMonthLeaders(sectors: FpiSectorRow[], limit = 5): FpiSixMonthLeaders {
  const complete = sectors
    .filter((s): s is FpiSectorRow & { cum_6m_net_equity_cr: number } => s.cum_6m_net_equity_cr !== null)
    .map((s) => ({ sector_name: s.sector_name, cum_net_cr: s.cum_6m_net_equity_cr }));
  const bought = [...complete].sort((a, b) => b.cum_net_cr - a.cum_net_cr).slice(0, limit);
  const sold = [...complete]
    .filter((x) => x.cum_net_cr < 0)
    .sort((a, b) => a.cum_net_cr - b.cum_net_cr)
    .slice(0, limit);
  return { bought, sold, completeCount: complete.length };
}

/** Diverging heatmap colour: negative = rose/red, positive = green, intensity ~ sqrt(|v|/scale). */
export function flowHeatColor(value: number | null, scale: number): { backgroundColor: string; color: string } {
  if (value === null || scale <= 0 || Number.isNaN(value)) {
    return { backgroundColor: "transparent", color: "var(--text-subtle)" };
  }
  const intensity = Math.min(1, Math.sqrt(Math.abs(value) / scale));
  const alpha = 0.1 + 0.8 * intensity;
  const rgb = value > 0 ? "21, 128, 61" : value < 0 ? "190, 18, 60" : "100, 116, 139";
  if (value === 0) return { backgroundColor: "color-mix(in srgb, var(--surface-muted) 70%, transparent)", color: "var(--text-muted)" };
  return {
    backgroundColor: `rgba(${rgb}, ${alpha.toFixed(3)})`,
    color: intensity > 0.55 ? "#ffffff" : "var(--text)",
  };
}

/** Robust symmetric scale for heatmap colouring: 95th percentile of |non-zero values|. */
export function heatScale(values: Array<number | null>): number {
  const abs = values
    .filter((v): v is number => v !== null && v !== 0)
    .map((v) => Math.abs(v))
    .sort((a, b) => a - b);
  if (abs.length === 0) return 0;
  const idx = Math.min(abs.length - 1, Math.floor(abs.length * 0.95));
  return Math.max(abs[idx], 1);
}

/* ---------------------------------------------------------------------------------------
 * Bulk/block deals + shareholding screens (Wave B)
 * ------------------------------------------------------------------------------------- */

export interface DealRow {
  trade_date: string;
  deal_type: "BULK" | "BLOCK";
  symbol: string;
  security_name: string | null;
  client_name: string;
  side: "BUY" | "SELL";
  quantity: number;
  price: number;
  value_cr: number;
  pct_equity: number | null;
}

export interface DealsPayload {
  rows: DealRow[];
  total: number;
  latest_date: string | null;
  bulk_count: number;
  block_count: number;
}

export interface ShareholdingScreenRow {
  symbol: string;
  company_name: string;
  sector_name: string | null;
  period_end: string;
  prev_period_end: string | null;
  promoter_pct: number | null;
  fii_pct: number | null;
  dii_pct: number | null;
  public_pct: number | null;
  promoter_chg: number | null;
  fii_chg: number | null;
  dii_chg: number | null;
  close: number | null;
  rs_rank: number | null;
}

export interface ShareholdingScreensPayload {
  rows: ShareholdingScreenRow[];
  stocks_covered: number;
  latest_period_end: string | null;
}
