/**
 * Phase 3 Stock Intelligence shared helpers (client-safe: no server/db imports).
 *
 * Everything here is pure, deterministic logic over one stored session per stock:
 * - 21 preset screeners in 5 groups (Strength, New highs, Pullbacks, Momentum, Volume & bases)
 * - 10-filter custom screener
 * - swing setup names and rule text (ind_v1.1) and weekly flags
 * - rule-based earnings verdict tags (not analyst beat/miss estimates)
 */

/* ---------------------------------------------------------------------------------------
 * Types
 * ------------------------------------------------------------------------------------- */

export interface ScreenerUniverseRow {
  stock_id: number;
  symbol: string;
  company_name: string;
  sector_id: number | null;
  sector_name: string | null;
  cap_tier: string | null; // Large | Mid | Small | null (NSE index proxy)
  listing_date: string | null;
  trade_date: string;
  close: number; // raw traded close (Sourced)
  low: number;
  high: number;
  volume: number;
  adj_close: number;
  adj_factor: number;
  ret_1d: number | null;
  ret_1w: number | null;
  ret_1m: number | null;
  ret_3m: number | null;
  ret_6m: number | null;
  ret_12m: number | null;
  ret_10d: number | null;
  sma_20: number | null;
  sma_50: number | null;
  sma_200: number | null;
  ema_10: number | null;
  ema_20: number | null;
  rsi_14: number | null;
  rs_rank: number | null;
  at20_cr: number | null;
  vol_ratio_20: number | null;
  pct_from_52wh: number | null;
  pct_from_ath: number | null;
  gap_pct: number | null;
  is_nh_3m: boolean | null;
  is_nh_52w: boolean | null;
  range_10d_pct: number | null;
  range_30d_pct: number | null;
  range_60d_pct: number | null;
  stage: string | null;
  setup_flags: string[] | null;
  weekly_setup_flags: string[] | null;
  is_weekly_inside: boolean | null;
}

/**
 * Client-bound screener row: only the fields the results table and CSV
 * export actually use. The full universe row (~40 fields) stays server-side
 * for preset/filter evaluation; shipping it per result row dominated the
 * /screeners HTML payload.
 */
export type ScreenerResultRow = Pick<
  ScreenerUniverseRow,
  | "stock_id"
  | "symbol"
  | "company_name"
  | "sector_name"
  | "cap_tier"
  | "trade_date"
  | "close"
  | "ret_1d"
  | "ret_1w"
  | "ret_1m"
  | "ret_3m"
  | "rsi_14"
  | "rs_rank"
  | "at20_cr"
  | "vol_ratio_20"
  | "pct_from_52wh"
  | "pct_from_ath"
  | "stage"
  | "setup_flags"
  | "weekly_setup_flags"
  | "is_weekly_inside"
> & {
  sparkline: number[]; // split/bonus-adjusted closes, oldest → newest (60 sessions downsampled to ~31 points)
  matched_presets: string[]; // labels of selected presets this stock matched
};

export interface ScreenerMeta {
  trade_date: string | null;
  liquid_count: number; // at20 ≥ 1 cr
  liquid_5cr_count: number;
  scanned_count: number;
  total_active: number;
  cap_mapped: number;
}

export type PresetGroup = "Strength" | "New highs" | "Pullbacks" | "Momentum" | "Volume & bases";

export const PRESET_GROUP_ORDER: PresetGroup[] = [
  "Strength",
  "New highs",
  "Pullbacks",
  "Momentum",
  "Volume & bases",
];

export interface ScreenerPreset {
  id: string;
  label: string;
  group: PresetGroup;
  rule: string;
  test: (r: ScreenerUniverseRow) => boolean;
}

/* ---------------------------------------------------------------------------------------
 * Small numeric helpers
 * ------------------------------------------------------------------------------------- */

const n = (v: number | null | undefined): number | null =>
  v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v);

function hasSetup(r: ScreenerUniverseRow, name: string): boolean {
  return Array.isArray(r.setup_flags) && r.setup_flags.includes(name);
}

function hasWeekly(r: ScreenerUniverseRow, name: string): boolean {
  return Array.isArray(r.weekly_setup_flags) && r.weekly_setup_flags.includes(name);
}

/** Trend gate used by Tight base, Pullback 10/20 EMA: close > SMA50 > SMA200. */
export function dailyTrendGate(r: ScreenerUniverseRow): boolean {
  const s50 = n(r.sma_50);
  const s200 = n(r.sma_200);
  return s50 !== null && s200 !== null && r.adj_close > s50 && s50 > s200;
}

export function daysListed(r: Pick<ScreenerUniverseRow, "listing_date" | "trade_date">): number | null {
  if (!r.listing_date) return null;
  const t = Date.parse(`${r.trade_date}T00:00:00Z`);
  const l = Date.parse(`${r.listing_date}T00:00:00Z`);
  if (Number.isNaN(t) || Number.isNaN(l)) return null;
  return Math.round((t - l) / 86_400_000);
}

/* ---------------------------------------------------------------------------------------
 * The 21 preset screeners (run on the liquid baseline: 20D median turnover ≥ ₹1 cr)
 * ------------------------------------------------------------------------------------- */

export const SCREENER_PRESETS: ScreenerPreset[] = [
  // ── Strength ────────────────────────────────────────────────────────────────────────
  {
    id: "rs-leaders",
    label: "RS leaders",
    group: "Strength",
    rule: "Relative-strength rank ≥ 90 of 99 (4·3M + 2·6M + 2·9M + 2·12M weighted return percentile)",
    test: (r) => (n(r.rs_rank) ?? 0) >= 90,
  },
  {
    id: "uptrend",
    label: "Uptrend",
    group: "Strength",
    rule: "Stage = Uptrend: close > 50 DMA > 200 DMA and close ≥ 20 DMA",
    test: (r) => r.stage === "Uptrend",
  },
  {
    id: "breakout",
    label: "Breakout stage",
    group: "Strength",
    rule: "Stage = Breakout: within 3% of the 52-week high, close > 50 DMA > 200 DMA, positive day",
    test: (r) => r.stage === "Breakout",
  },

  // ── New highs ───────────────────────────────────────────────────────────────────────
  {
    id: "near-52w-high",
    label: "Near 52W high",
    group: "New highs",
    rule: "Close within 5% of the 52-week high (rolling 252-session adjusted high)",
    test: (r) => (n(r.pct_from_52wh) ?? -999) >= -5,
  },
  {
    id: "at-ath",
    label: "At loaded-history high",
    group: "New highs",
    rule: "Close within 3% of the highest adjusted price in AlphaDesk's loaded history (from Jun 2025 — not a lifetime high)",
    test: (r) => (n(r.pct_from_ath) ?? -999) >= -3,
  },
  {
    id: "new-52w-high",
    label: "New 52W high today",
    group: "New highs",
    rule: "Today's adjusted high equals the 252-session high (range must be non-flat)",
    test: (r) => r.is_nh_52w === true,
  },
  {
    id: "new-3m-high",
    label: "New 3M high today",
    group: "New highs",
    rule: "Today's adjusted high equals the 63-session high (range must be non-flat)",
    test: (r) => r.is_nh_3m === true,
  },
  {
    id: "recent-ipos",
    label: "Recent IPOs",
    group: "New highs",
    rule: "Listing date within the last 365 days (stocks without enough history show warm-up / no stage)",
    test: (r) => {
      const d = daysListed(r);
      return d !== null && d >= 0 && d <= 365;
    },
  },

  // ── Pullbacks ───────────────────────────────────────────────────────────────────────
  {
    id: "pullback-10-ema",
    label: "Pullback 10 EMA",
    group: "Pullbacks",
    rule: "Swing setup: close > 50 DMA > 200 DMA, day's low ≤ 1.01× 10 EMA, close ≥ 0.985× 10 EMA, within 15% of 52W high",
    test: (r) => hasSetup(r, "Pullback 10 EMA"),
  },
  {
    id: "pullback-50-dma",
    label: "Pullback 50 DMA",
    group: "Pullbacks",
    rule: "50 DMA > 200 DMA, day's low tags the 50 DMA (≤ 1.01×), close holds ≥ 0.985× 50 DMA, within 15% of 52W high",
    test: (r) => {
      const s50 = n(r.sma_50);
      const s200 = n(r.sma_200);
      const pct52 = n(r.pct_from_52wh);
      if (s50 === null || s200 === null || pct52 === null) return false;
      return (
        s50 > s200 &&
        r.low <= s50 * 1.01 &&
        r.adj_close >= s50 * 0.985 &&
        r.adj_close > s200 &&
        pct52 >= -15
      );
    },
  },
  {
    id: "rsi-reset",
    label: "RSI reset 40–50",
    group: "Pullbacks",
    rule: "Close > 50 DMA > 200 DMA with RSI-14 between 40 and 50 (cooled-off strength)",
    test: (r) => {
      const rsi = n(r.rsi_14);
      return dailyTrendGate(r) && rsi !== null && rsi >= 40 && rsi <= 50;
    },
  },

  // ── Momentum ────────────────────────────────────────────────────────────────────────
  {
    id: "rsi-strength",
    label: "RSI strength ≥ 65",
    group: "Momentum",
    rule: "RSI-14 ≥ 65 with close above the 50 DMA",
    test: (r) => {
      const rsi = n(r.rsi_14);
      const s50 = n(r.sma_50);
      return rsi !== null && rsi >= 65 && s50 !== null && r.adj_close > s50;
    },
  },
  {
    id: "up-20-5d",
    label: "Up 20% in 5D",
    group: "Momentum",
    rule: "5-session return ≥ +20%",
    test: (r) => (n(r.ret_1w) ?? -999) >= 20,
  },
  {
    id: "up-20-10d",
    label: "Up 20% in 10D",
    group: "Momentum",
    rule: "10-session return ≥ +20%",
    test: (r) => (n(r.ret_10d) ?? -999) >= 20,
  },
  {
    id: "gainers-4",
    label: "Gainers ≥ 4%",
    group: "Momentum",
    rule: "1-day return ≥ +4%",
    test: (r) => (n(r.ret_1d) ?? -999) >= 4,
  },
  {
    id: "losers-4",
    label: "Losers ≤ −4%",
    group: "Momentum",
    rule: "1-day return ≤ −4%",
    test: (r) => (n(r.ret_1d) ?? 999) <= -4,
  },

  // ── Volume & bases ──────────────────────────────────────────────────────────────────
  {
    id: "breakout-volume",
    label: "Breakout + volume",
    group: "Volume & bases",
    rule: "Swing setup: Breakout stage with volume ≥ 1.5× the prior 20-session average",
    test: (r) => hasSetup(r, "Breakout"),
  },
  {
    id: "volume-surge",
    label: "Volume surge",
    group: "Volume & bases",
    rule: "Volume ≥ 3× the prior 20-session average with a positive day",
    test: (r) => (n(r.vol_ratio_20) ?? 0) >= 3 && (n(r.ret_1d) ?? 0) > 0,
  },
  {
    id: "weekly-inside",
    label: "Weekly inside bar",
    group: "Volume & bases",
    rule: "The current weekly bar's high ≤ prior week's high and low ≥ prior week's low (Friday-anchored weeks)",
    test: (r) => r.is_weekly_inside === true,
  },
  {
    id: "cup-handle-proxy",
    label: "Cup-with-handle proxy",
    group: "Volume & bases",
    rule: "Trend intact (close > 50 DMA > 200 DMA), 3–20% below the 52W high, 60D range ≤ 25% and 10D range ≤ 0.55× the 60D range",
    test: (r) => {
      if (!dailyTrendGate(r)) return false;
      const pct52 = n(r.pct_from_52wh);
      const r10 = n(r.range_10d_pct);
      const r60 = n(r.range_60d_pct);
      if (pct52 === null || r10 === null || r60 === null) return false;
      return pct52 <= -3 && pct52 >= -20 && r60 <= 25 && r10 <= 0.55 * r60;
    },
  },
  {
    id: "tightening-bases",
    label: "Tightening bases",
    group: "Volume & bases",
    rule: "Trend intact, 10D range ≤ 0.6× the 30D range, 30D range ≤ 0.85× the 60D range, 60D range ≤ 25%",
    test: (r) => {
      if (!dailyTrendGate(r)) return false;
      const r10 = n(r.range_10d_pct);
      const r30 = n(r.range_30d_pct);
      const r60 = n(r.range_60d_pct);
      if (r10 === null || r30 === null || r60 === null) return false;
      return r10 <= 0.6 * r30 && r30 <= 0.85 * r60 && r60 <= 25;
    },
  },
];

export const PRESET_IDS: string[] = SCREENER_PRESETS.map((p) => p.id);

export function getPresets(ids: string[]): ScreenerPreset[] {
  const wanted = new Set(ids);
  return SCREENER_PRESETS.filter((p) => wanted.has(p.id));
}

export function parsePresetIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of raw.split(",")) {
    const clean = id.trim();
    if (PRESET_IDS.includes(clean) && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

/* ---------------------------------------------------------------------------------------
 * Results ranking + CSV helpers
 * ------------------------------------------------------------------------------------- */

/** Deterministic order for screened stocks: RS rank desc, then 20D turnover desc, then symbol. */
export function sortScreenerRows<T extends ScreenerUniverseRow>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const ra = n(a.rs_rank);
    const rb = n(b.rs_rank);
    if (ra !== rb) {
      if (ra === null) return 1;
      if (rb === null) return -1;
      return rb - ra;
    }
    const aa = n(a.at20_cr) ?? -1;
    const ab = n(b.at20_cr) ?? -1;
    if (aa !== ab) return ab - aa;
    return a.symbol.localeCompare(b.symbol);
  });
}

export function screenerCsv(rows: ScreenerResultRow[], tradeDate: string | null): string {
  const header = [
    "Symbol",
    "Company",
    "Sector",
    "Cap tier",
    "As-of date",
    "Date",
    "Price",
    "1D %",
    "1W %",
    "1M %",
    "3M %",
    "RS rank",
    "RSI-14",
    "AT20 (Rs cr)",
    "Vol x 20D avg",
    "% from 52W high",
    "% from loaded-history high",
    "Stage",
    "Daily setups",
    "Weekly setups",
    "Matched presets",
  ];
  const esc = (v: unknown): string => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const num = (v: number | null | undefined, d = 2): string =>
    v === null || v === undefined || Number.isNaN(Number(v)) ? "" : Number(v).toFixed(d);
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.symbol,
        r.company_name,
        r.sector_name ?? "",
        r.cap_tier ?? "",
        tradeDate ?? r.trade_date ?? "",
        r.trade_date ?? tradeDate ?? "",
        num(r.close, 2),
        num(r.ret_1d, 2),
        num(r.ret_1w, 2),
        num(r.ret_1m, 2),
        num(r.ret_3m, 2),
        num(r.rs_rank, 1),
        num(r.rsi_14, 1),
        num(r.at20_cr, 2),
        num(r.vol_ratio_20, 2),
        num(r.pct_from_52wh, 2),
        num(r.pct_from_ath, 2),
        r.stage ?? "",
        (r.setup_flags ?? []).join("; "),
        (r.weekly_setup_flags ?? []).join("; "),
        r.matched_presets.join("; "),
      ]
        .map(esc)
        .join(","),
    );
  }
  return lines.join("\n");
}

export function tradingViewList(rows: Array<{ symbol: string }>): string {
  return rows.map((r) => `NSE:${r.symbol}`).join(",");
}

/* ---------------------------------------------------------------------------------------
 * Custom screener: 10 filters (no forced turnover floor)
 * ------------------------------------------------------------------------------------- */

export interface CustomFilters {
  rsMin: number | null; // RS rank ≥
  near52w: number | null; // within X% of 52W high
  nearAth: number | null; // within X% of loaded-history high
  sectorId: number | null;
  size: string | null; // Large | Mid | Small
  minAt20: number | null; // ₹ cr
  minVolume: number | null; // shares traded today
  stage: string | null;
  rsiMin: number | null;
  rsiMax: number | null;
}

export const EMPTY_FILTERS: CustomFilters = {
  rsMin: null,
  near52w: null,
  nearAth: null,
  sectorId: null,
  size: null,
  minAt20: null,
  minVolume: null,
  stage: null,
  rsiMin: null,
  rsiMax: null,
};

export const STAGE_OPTIONS = ["Breakout", "Uptrend", "Pullback", "Sideways", "Downtrend"] as const;
export const SIZE_OPTIONS = ["Large", "Mid", "Small"] as const;

export const CUSTOM_FILTER_DEFS: Array<{ key: keyof CustomFilters; label: string; hint: string }> = [
  { key: "rsMin", label: "RS rank at least", hint: "Relative-strength percentile rank, 1–99" },
  { key: "near52w", label: "Within % of 52W high", hint: "pct_from_52wh ≥ −X%" },
  { key: "nearAth", label: "Within % of loaded-history high", hint: "pct_from_ath ≥ −X% (high since Jun 2025)" },
  { key: "sectorId", label: "Sector", hint: "22 NSE industry sectors built from Nifty Total Market constituents" },
  { key: "size", label: "Company size", hint: "NSE index proxy: Large = Nifty 100, Mid = Midcap 150, Small = Smallcap 250 constituents" },
  { key: "minAt20", label: "Min 20D turnover (₹ cr)", hint: "20-session median traded value" },
  { key: "minVolume", label: "Min daily volume (shares)", hint: "Today's traded quantity from the NSE Bhavcopy" },
  { key: "stage", label: "Trend stage", hint: "5-stage deterministic classification (needs 200 sessions)" },
  { key: "rsiMin", label: "RSI-14 from", hint: "Lower bound, inclusive" },
  { key: "rsiMax", label: "RSI-14 to", hint: "Upper bound, inclusive" },
];

function parseNum(raw: string | undefined | null): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim().replace(/,/g, "");
  if (!s) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

export function parseCustomFilters(params: Record<string, string | undefined>): CustomFilters {
  const size = (params.size ?? "").trim();
  const stage = (params.stage ?? "").trim();
  const sector = parseNum(params.sector);
  return {
    rsMin: parseNum(params.rsMin),
    near52w: parseNum(params.near52w),
    nearAth: parseNum(params.nearAth),
    sectorId: sector !== null && Number.isFinite(sector) ? Math.round(sector) : null,
    size: (SIZE_OPTIONS as readonly string[]).includes(size) ? size : null,
    minAt20: parseNum(params.at20),
    minVolume: parseNum(params.minVol),
    stage: (STAGE_OPTIONS as readonly string[]).includes(stage) ? stage : null,
    rsiMin: parseNum(params.rsiMin),
    rsiMax: parseNum(params.rsiMax),
  };
}

export function customFiltersToQuery(f: CustomFilters): string {
  const q = new URLSearchParams();
  if (f.rsMin !== null) q.set("rsMin", String(f.rsMin));
  if (f.near52w !== null) q.set("near52w", String(f.near52w));
  if (f.nearAth !== null) q.set("nearAth", String(f.nearAth));
  if (f.sectorId !== null) q.set("sector", String(f.sectorId));
  if (f.size) q.set("size", f.size);
  if (f.minAt20 !== null) q.set("at20", String(f.minAt20));
  if (f.minVolume !== null) q.set("minVol", String(f.minVolume));
  if (f.stage) q.set("stage", f.stage);
  if (f.rsiMin !== null) q.set("rsiMin", String(f.rsiMin));
  if (f.rsiMax !== null) q.set("rsiMax", String(f.rsiMax));
  return q.toString();
}

export function countActiveFilters(f: CustomFilters): number {
  return Object.values(f).filter((v) => v !== null && v !== "").length;
}

export function describeCustomFilters(
  f: CustomFilters,
  sectors: Array<{ sector_id: number; name: string }>,
): Array<{ label: string; value: string }> {
  const out: Array<{ label: string; value: string }> = [];
  if (f.rsMin !== null) out.push({ label: "RS rank ≥", value: String(f.rsMin) });
  if (f.near52w !== null) out.push({ label: "Within 52W high", value: `${f.near52w}%` });
  if (f.nearAth !== null) out.push({ label: "Within loaded-history high", value: `${f.nearAth}%` });
  if (f.sectorId !== null) {
    out.push({
      label: "Sector",
      value: sectors.find((s) => s.sector_id === f.sectorId)?.name ?? `#${f.sectorId}`,
    });
  }
  if (f.size) out.push({ label: "Size", value: f.size });
  if (f.minAt20 !== null) out.push({ label: "20D turnover ≥", value: `₹${f.minAt20} Cr` });
  if (f.minVolume !== null)
    out.push({ label: "Daily volume ≥", value: `${f.minVolume.toLocaleString("en-IN")} sh` });
  if (f.stage) out.push({ label: "Stage", value: f.stage });
  if (f.rsiMin !== null) out.push({ label: "RSI ≥", value: String(f.rsiMin) });
  if (f.rsiMax !== null) out.push({ label: "RSI ≤", value: String(f.rsiMax) });
  return out;
}

export function applyCustomFilters(
  rows: ScreenerUniverseRow[],
  f: CustomFilters,
): ScreenerUniverseRow[] {
  return rows.filter((r) => {
    if (f.rsMin !== null && !((n(r.rs_rank) ?? -1) >= f.rsMin)) return false;
    if (f.near52w !== null && !((n(r.pct_from_52wh) ?? -999) >= -f.near52w)) return false;
    if (f.nearAth !== null && !((n(r.pct_from_ath) ?? -999) >= -f.nearAth)) return false;
    if (f.sectorId !== null && r.sector_id !== f.sectorId) return false;
    if (f.size && r.cap_tier !== f.size) return false;
    if (f.minAt20 !== null && !((n(r.at20_cr) ?? -1) >= f.minAt20)) return false;
    if (f.minVolume !== null && !((n(r.volume) ?? -1) >= f.minVolume)) return false;
    if (f.stage && r.stage !== f.stage) return false;
    if (f.rsiMin !== null && !((n(r.rsi_14) ?? -1) >= f.rsiMin)) return false;
    if (f.rsiMax !== null && !((n(r.rsi_14) ?? 999) <= f.rsiMax)) return false;
    return true;
  });
}

/* ---------------------------------------------------------------------------------------
 * Swing setups (ind_v1.1)
 * ------------------------------------------------------------------------------------- */

export interface SwingSetupDef {
  name: string;
  daily: string;
  weekly: string;
}

export const SWING_SETUPS: SwingSetupDef[] = [
  {
    name: "VCP / tight base",
    daily: "Close > 50 DMA > 200 DMA · 10D range ≤ 8% and ≤ 0.6× 30D range · 30D range ≤ 0.85× 60D range · within 15% of 52W high · volume ≤ 1.0× 20D average (dry-up)",
    weekly: "Same daily contraction test on the latest session, shown alongside weekly flags",
  },
  {
    name: "Pullback 20/50 DMA",
    daily: "50 DMA > 200 DMA · day's low tags 20 or 50 DMA (≤ 1.01×) · close holds ≥ 0.985× that DMA · within 20% of 52W high",
    weekly: "Same daily DMA-tag test on the latest session, shown alongside weekly flags",
  },
  {
    name: "Pivot / breakout",
    daily: "Breakout setup flag, or within 3% of 52W high with 10D range ≤ 8% (coiled at the pivot)",
    weekly: "Same daily pivot test on the latest session, shown alongside weekly flags",
  },
  {
    name: "Tight base",
    daily: "Close > 50 DMA > 200 DMA · 10D high–low range ≤ 8% · 30D range ≤ 15% · within 8% of 52W high",
    weekly: "Close > 30W SMA and 10W SMA > 30W SMA · 6-week range ≤ 12% · within 10% of loaded-history weekly high",
  },
  {
    name: "Pullback 10 EMA",
    daily: "Close > 50 DMA > 200 DMA · low ≤ 1.01× 10 EMA · close ≥ 0.985× 10 EMA · within 15% of 52W high",
    weekly: "10W SMA > 30W SMA and close > 30W SMA · week low ≤ 1.02× 10W EMA · close ≥ 0.98× 10W EMA",
  },
  {
    name: "Pullback 20 EMA",
    daily: "Close > 50 DMA > 200 DMA · low ≤ 1.01× 20 EMA · close ≥ 0.985× 20 EMA · within 20% of 52W high",
    weekly: "10W SMA > 30W SMA and close > 30W SMA · week low ≤ 1.02× 20W EMA · close ≥ 0.98× 20W EMA",
  },
  {
    name: "Breakout",
    daily: "Trend stage = Breakout (within 3% of 52W high, close > 50 DMA > 200 DMA, up day) · volume ≥ 1.5× prior 20-session average",
    weekly: "Weekly trend gate · week close ≥ prior 12-week high · volume ≥ 1.3× prior 10-week average · week up",
  },
  {
    name: "Episodic pivot",
    daily: "Gap ≥ 4% or 1-day return ≥ 7% · volume ≥ 2× prior 20-session average · close in top 40% of the day's range · close > 50 DMA",
    weekly: "Week return ≥ +10% · volume ≥ 1.8× prior 10-week average · close > 30W SMA (current partial week included)",
  },
];

export const SETUP_NAMES: string[] = SWING_SETUPS.map((s) => s.name);

export function setupTone(name: string): "brand" | "info" | "pos" | "plum" | "warn" | "neutral" {
  switch (name) {
    case "Tight base":
    case "VCP / tight base":
      return "brand";
    case "Pullback 20/50 DMA":
      return "info";
    case "Pivot / breakout":
      return "pos";
    case "Pullback 10 EMA":
    case "Pullback 20 EMA":
      return "info";
    case "Breakout":
      return "pos";
    case "Episodic pivot":
      return "plum";
    default:
      return "neutral";
  }
}

/** Weekly resample covers the current partial week ending at this session (Friday-anchored). */
export function weekEndingLabel(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const dow = d.getUTCDay(); // 0 Sun … 6 Sat
  const add = dow === 6 ? 6 : (5 - dow + 7) % 7;
  d.setUTCDate(d.getUTCDate() + add);
  return d.toISOString().slice(0, 10);
}

/* ---------------------------------------------------------------------------------------
 * Screener as-of (backtest) date
 * ------------------------------------------------------------------------------------- */

/** Validate a YYYY-MM-DD as-of date: real calendar date, not in the future (IST). */
export function parseAsOfDate(
  raw: string | null | undefined,
  todayIst: string,
): { date: string | null; error: string | null } {
  const s = (raw ?? "").trim();
  if (!s) return { date: null, error: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return { date: null, error: `“${s}” is not a YYYY-MM-DD date.` };
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s)
    return { date: null, error: `“${s}” is not a real calendar date.` };
  if (s > todayIst) return { date: null, error: `${s} is in the future — showing the latest session instead.` };
  return { date: s, error: null };
}

/* ---------------------------------------------------------------------------------------
 * Earnings: verdict tags, profit YoY display and sort helpers
 * ------------------------------------------------------------------------------------- */

export type EarningsVerdict = "Strong" | "Steady" | "Weak" | "Turnaround" | "Loss";

export const VERDICT_ORDER: EarningsVerdict[] = ["Strong", "Steady", "Weak", "Turnaround", "Loss"];

export const VERDICT_RULE: Record<EarningsVerdict, string> = {
  Strong: "Profit-making and net profit YoY ≥ +20%",
  Steady: "Profit-making and net profit YoY between 0% and +20%",
  Weak: "Profit-making and net profit YoY < 0%",
  Turnaround: "Prior-year quarter was a loss, current quarter is profitable (profit YoY shown as NM)",
  Loss: "Current quarter is loss-making (profit YoY shown as NM, with narrowed / widened / swing flag)",
};

export const VERDICT_TONE: Record<EarningsVerdict, "pos" | "brand" | "warn" | "info" | "neg"> = {
  Strong: "pos",
  Steady: "brand",
  Weak: "warn",
  Turnaround: "info",
  Loss: "neg",
};

export interface VerdictInput {
  net_profit_cr: number | null;
  profit_yoy_pct: number | null;
  profit_turn_flag: string | null;
}

/** Deterministic rule-based tag from stored YoY maths — NOT an analyst beat/miss estimate. */
export function earningsVerdict(r: VerdictInput): EarningsVerdict | null {
  if (r.net_profit_cr !== null && r.net_profit_cr < 0) return "Loss";
  if (r.profit_turn_flag === "TURNAROUND") return "Turnaround";
  if (r.net_profit_cr === null) return null;
  if (r.profit_yoy_pct === null) return null;
  if (r.profit_yoy_pct >= 20) return "Strong";
  if (r.profit_yoy_pct >= 0) return "Steady";
  return "Weak";
}

export const TURN_FLAG_LABEL: Record<string, string> = {
  TURNAROUND: "Turnaround",
  SWING_TO_LOSS: "Swing to loss",
  LOSS_NARROWED: "Loss narrowed",
  LOSS_WIDENED: "Loss widened",
};

/** Human label for the profit YoY cell: signed % or an honest NM flag. */
export function profitYoyLabel(r: VerdictInput): string {
  if (r.profit_turn_flag) return TURN_FLAG_LABEL[r.profit_turn_flag] ?? "NM";
  if (r.profit_yoy_pct !== null) {
    const v = Number(r.profit_yoy_pct);
    return `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
  }
  return "NM";
}

export function profitYoyTone(r: VerdictInput): "pos" | "neg" | "warn" | "muted" {
  if (r.profit_turn_flag === "TURNAROUND") return "pos";
  if (r.profit_turn_flag) return "neg";
  if (r.profit_yoy_pct === null) return "muted";
  return r.profit_yoy_pct > 0 ? "pos" : r.profit_yoy_pct < 0 ? "neg" : "muted";
}

/* ---------------------------------------------------------------------------------------
 * Stock detail: chart ranges
 * ------------------------------------------------------------------------------------- */

export const CHART_RANGES: Array<{ key: string; label: string; sessions: number }> = [
  { key: "3m", label: "3M", sessions: 63 },
  { key: "6m", label: "6M", sessions: 126 },
  { key: "1y", label: "1Y", sessions: 252 },
  { key: "2y", label: "2Y", sessions: 504 },
  { key: "all", label: "All", sessions: 100_000 },
];
