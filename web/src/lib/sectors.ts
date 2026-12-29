/**
 * Phase 2 Sector Intelligence shared helpers (client-safe: no server/db imports).
 *
 * RRG here is an open approximation (sector_v1.0), not the proprietary RRG® formula:
 *   RS           = 100 × entity / benchmark
 *   RS-Ratio     = EMA(100 × RS / SMA(RS))      daily 50/15 · weekly 10/3
 *   RS-Momentum  = EMA(100 × RS-Ratio / RS-Ratio[t−1])
 * Leading (≥100, ≥100) · Weakening (≥100, <100) · Lagging (<100, <100) · Improving (<100, ≥100)
 */

export type RrgMode = "sector_indices" | "broad_indices" | "stock_sectors";
export type RrgTimeframe = "daily" | "weekly";
export type Quadrant = "Leading" | "Weakening" | "Lagging" | "Improving";

export interface RrgPoint {
  r: number;
  m: number;
  q: string | null;
}

export interface RrgEntity {
  id: string;
  code: string;
  label: string;
  note: string | null;
  category: string; // SECTORAL | BROAD | STOCK_SECTOR
  trail: Array<RrgPoint | null>; // aligned to payload.dates
  firstIdx: number; // first non-null index in trail (-1 if none)
  latestRank?: number | null;
}

export interface SectorRrgPayload {
  mode: RrgMode;
  benchmark: string;
  benchmarkName: string;
  timeframe: RrgTimeframe;
  dates: string[];
  entities: RrgEntity[];
}

/** Coverage counters stored on the `sector_metrics` dataset_freshness row. */
export interface SectorCoverage {
  mapped_active_stocks?: number;
  unmapped_active_stocks?: number;
  active_universe?: number;
  coverage_pct?: number | null;
  thin_sectors?: string[];
  formula_version?: string;
  benchmarks?: string[];
  sector_metric_rows?: number;
  index_rrg_rows?: number;
}

export const RRG_BENCHMARK_OPTIONS: ReadonlyArray<{ symbol: string; label: string }> = [
  { symbol: "NIFTY_TOTAL_MARKET", label: "Nifty Total Market" },
  { symbol: "NIFTY_500", label: "Nifty 500" },
  { symbol: "NIFTY_50", label: "Nifty 50" },
  { symbol: "NIFTY_MIDCAP_150", label: "Nifty Midcap 150" },
  { symbol: "NIFTY_SMALLCAP_250", label: "Nifty Smallcap 250" },
];

export const RRG_BENCHMARK_SYMBOLS: string[] = RRG_BENCHMARK_OPTIONS.map((b) => b.symbol);

export function isRrgBenchmark(value: string): boolean {
  return RRG_BENCHMARK_SYMBOLS.includes(value);
}

export const RRG_MODES: RrgMode[] = ["sector_indices", "broad_indices", "stock_sectors"];

export const RRG_MODE_OPTIONS: ReadonlyArray<{ value: RrgMode; label: string; hint: string }> = [
  {
    value: "sector_indices",
    label: "Sector indices",
    hint: "18 official Nifty sectoral indices with long OHLC history",
  },
  {
    value: "broad_indices",
    label: "Broad indices",
    hint: "14 Nifty broad-market indices (India VIX excluded)",
  },
  {
    value: "stock_sectors",
    label: "Stock sectors",
    hint: "22 equal-weight sector composites built from mapped NSE mainboard stocks",
  },
];

export const RRG_TIMEFRAMES: RrgTimeframe[] = ["daily", "weekly"];

export function isRrgMode(value: string): value is RrgMode {
  return (RRG_MODES as string[]).includes(value);
}

export function isRrgTimeframe(value: string): value is RrgTimeframe {
  return value === "daily" || value === "weekly";
}

export function rrgDaysFor(timeframe: RrgTimeframe): number {
  return timeframe === "daily" ? 160 : 80;
}

export function rrgDefaultTail(timeframe: RrgTimeframe): number {
  return timeframe === "daily" ? 22 : 10;
}

export function rrgMaxTail(timeframe: RrgTimeframe): number {
  return timeframe === "daily" ? 45 : 30;
}

export function quadrantOf(value: string | null | undefined): Quadrant | null {
  switch (value) {
    case "Leading":
    case "Weakening":
    case "Lagging":
    case "Improving":
      return value;
    default:
      return null;
  }
}

export function classifyQuadrant(ratio: number, momentum: number): Quadrant {
  if (ratio >= 100) return momentum >= 100 ? "Leading" : "Weakening";
  return momentum >= 100 ? "Improving" : "Lagging";
}

export type QuadrantTone = "pos" | "warn" | "neg" | "info";

export const QUADRANT_META: Record<
  Quadrant,
  { tone: QuadrantTone; color: string; position: string; rule: string; blurb: string }
> = {
  Leading: {
    tone: "pos",
    color: "#10b981",
    position: "Top-right",
    rule: "RS-Ratio ≥ 100 · RS-Momentum ≥ 100",
    blurb: "Outperforming the benchmark and relative strength still rising.",
  },
  Weakening: {
    tone: "warn",
    color: "#f59e0b",
    position: "Bottom-right",
    rule: "RS-Ratio ≥ 100 · RS-Momentum < 100",
    blurb: "Still outperforming, but relative strength is fading.",
  },
  Lagging: {
    tone: "neg",
    color: "#f43f5e",
    position: "Bottom-left",
    rule: "RS-Ratio < 100 · RS-Momentum < 100",
    blurb: "Underperforming and relative strength still falling.",
  },
  Improving: {
    tone: "info",
    color: "#3b82f6",
    position: "Top-left",
    rule: "RS-Ratio < 100 · RS-Momentum ≥ 100",
    blurb: "Underperforming, but relative strength is recovering.",
  },
};

export const QUADRANT_ORDER: Quadrant[] = ["Leading", "Weakening", "Lagging", "Improving"];

export function quadrantTone(value: string | null | undefined): QuadrantTone | "neutral" {
  const q = quadrantOf(value);
  return q ? QUADRANT_META[q].tone : "neutral";
}

/** Distinct trail colours (mid-tone hex values readable on light and dark surfaces). */
export const RRG_PALETTE: string[] = [
  "#0d9488",
  "#d97706",
  "#2563eb",
  "#e11d48",
  "#7c3aed",
  "#059669",
  "#db2777",
  "#0284c7",
  "#ca8a04",
  "#4f46e5",
  "#ea580c",
  "#475569",
  "#65a30d",
  "#b45309",
  "#9333ea",
  "#0891b2",
  "#be123c",
  "#15803d",
  "#c026d3",
  "#1d4ed8",
  "#a16207",
  "#334155",
  "#0f766e",
  "#f97316",
  "#6d28d9",
  "#0369a1",
  "#bbf7d0",
  "#fda4af",
  "#fde68a",
  "#c7d2fe",
  "#99f6e4",
  "#fbcfe8",
];

export function rrgColor(index: number): string {
  return RRG_PALETTE[index % RRG_PALETTE.length];
}

/** Compact chart labels for the 22 NSE industry sectors (code -> short name). */
export const SECTOR_SHORT_LABELS: Record<string, string> = {
  AUTOMOBILE_AND_AUTO_COMPONENTS: "Auto",
  CAPITAL_GOODS: "Capital Goods",
  CHEMICALS: "Chemicals",
  CONSTRUCTION: "Construction",
  CONSTRUCTION_MATERIALS: "Constr. Materials",
  CONSUMER_DURABLES: "Durables",
  CONSUMER_SERVICES: "Cons. Services",
  DIVERSIFIED: "Diversified",
  FAST_MOVING_CONSUMER_GOODS: "FMCG",
  FINANCIAL_SERVICES: "Financials",
  FOREST_MATERIALS: "Forest",
  HEALTHCARE: "Healthcare",
  INFORMATION_TECHNOLOGY: "IT",
  MEDIA_ENTERTAINMENT_PUBLICATION: "Media",
  METALS_MINING: "Metals",
  OIL_GAS_CONSUMABLE_FUELS: "Oil & Gas",
  POWER: "Power",
  REALTY: "Realty",
  SERVICES: "Services",
  TELECOMMUNICATION: "Telecom",
  TEXTILES: "Textiles",
  UTILITIES: "Utilities",
};

export function rrgChartLabel(entity: Pick<RrgEntity, "code" | "label" | "category">): string {
  if (entity.category === "STOCK_SECTOR") {
    return SECTOR_SHORT_LABELS[entity.code] ?? entity.label;
  }
  const rest = entity.label.replace(/^Nifty\s+/i, "").trim();
  // Keep "Nifty 50", "Nifty 100", "Nifty Midcap 150" readable: only strip the prefix when
  // the remainder is not a bare number.
  if (rest && rest !== entity.label && !/^\d/.test(rest)) return rest;
  return entity.label;
}

export interface TrailSlicePoint {
  idx: number;
  r: number;
  m: number;
  q: Quadrant | null;
}

/** Last `tail` valid points ending at or before `asOfIdx`. */
export function sliceTrail(
  trail: Array<RrgPoint | null>,
  asOfIdx: number,
  tail: number,
): TrailSlicePoint[] {
  const out: TrailSlicePoint[] = [];
  const end = Math.min(asOfIdx, trail.length - 1);
  const start = Math.max(0, end - tail + 1);
  for (let i = start; i <= end; i++) {
    const p = trail[i];
    if (!p) continue;
    out.push({ idx: i, r: p.r, m: p.m, q: quadrantOf(p.q) ?? classifyQuadrant(p.r, p.m) });
  }
  return out;
}

/** Stable half-span (in RS points) that covers every valid point of every entity. */
export function computeAutoSpan(entities: RrgEntity[]): number {
  let maxDev = 0;
  for (const e of entities) {
    for (const p of e.trail) {
      if (!p) continue;
      maxDev = Math.max(maxDev, Math.abs(p.r - 100), Math.abs(p.m - 100));
    }
  }
  return Math.max(1.5, Math.ceil(maxDev * 1.16 * 10) / 10);
}

export function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

export function benchmarkLabel(symbol: string): string {
  return RRG_BENCHMARK_OPTIONS.find((b) => b.symbol === symbol)?.label ?? symbol;
}

/** Minimum weekly NSE archive samples needed before a 7Y P/E percentile is shown (2 years). */
export const PE_HISTORY_MIN_SAMPLES = 104;

export type PeBandTone = "pos" | "info" | "neutral" | "warn" | "neg";

export interface PeBand {
  key: "CHEAP" | "BELOW_USUAL" | "USUAL" | "ABOVE_USUAL" | "EXPENSIVE" | "INSUFFICIENT";
  label: string;
  tone: PeBandTone;
  hint: string;
}

/**
 * Reading for the trailing 7-year P/E percentile (index_val_v1.0).
 * Percentile = share of weekly archive P/E samples below the latest P/E (mid-rank for ties).
 */
export function peBand(percentile: number | null | undefined, samples: number): PeBand {
  if (percentile === null || percentile === undefined || !Number.isFinite(percentile) || samples < PE_HISTORY_MIN_SAMPLES) {
    return {
      key: "INSUFFICIENT",
      label: "Insufficient history",
      tone: "neutral",
      hint: `Needs at least ${PE_HISTORY_MIN_SAMPLES} weekly valuation samples (about 2 years); ${samples} stored.`,
    };
  }
  if (percentile <= 20) {
    return { key: "CHEAP", label: "Cheap", tone: "pos", hint: "P/E is in the cheapest 20% of its last 7 years of weekly samples." };
  }
  if (percentile <= 40) {
    return { key: "BELOW_USUAL", label: "Below usual", tone: "info", hint: "P/E is between the 20th and 40th percentile of its last 7 years." };
  }
  if (percentile <= 60) {
    return { key: "USUAL", label: "Usual", tone: "neutral", hint: "P/E is near the middle (40th–60th percentile) of its last 7 years." };
  }
  if (percentile <= 80) {
    return { key: "ABOVE_USUAL", label: "Above usual", tone: "warn", hint: "P/E is between the 60th and 80th percentile of its last 7 years." };
  }
  return { key: "EXPENSIVE", label: "Expensive", tone: "neg", hint: "P/E is in the most expensive 20% of its last 7 years of weekly samples." };
}

/** Whole-number ordinal for percentile labels: 1 -> "1st", 2 -> "2nd", 13 -> "13th". */
export function ordinal(n: number): string {
  const v = Math.round(n);
  const mod100 = Math.abs(v) % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${v}th`;
  switch (Math.abs(v) % 10) {
    case 1:
      return `${v}st`;
    case 2:
      return `${v}nd`;
    case 3:
      return `${v}rd`;
    default:
      return `${v}th`;
  }
}

/** URL slug for an index detail page: NIFTY_50 -> nifty-50 */
export function indexSlug(symbol: string): string {
  return symbol.toLowerCase().replace(/_/g, "-");
}

export function sectorDetailHref(name: string): string {
  return `/sectors?name=${encodeURIComponent(name)}`;
}
