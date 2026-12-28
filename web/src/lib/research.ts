/**
 * Shared, dependency-free types and formatters for Phase 6 Market Data studies (`study_v1.0`).
 *
 * These mirror the JSON stored in `research_studies.summary_json` / `rows_json` by
 * `engine/alphadesk/research/runner.py`. Client components import only from this module.
 */

export type ResearchTab = "points" | "multibaggers" | "comebacks" | "themes";

export const RESEARCH_TABS: Array<{ key: ResearchTab; label: string; blurb: string }> = [
  { key: "points", label: "Data Points", blurb: "Rule-generated daily chart stories" },
  { key: "multibaggers", label: "Multibaggers", blurb: "20-year 5× / 10× episodes" },
  { key: "comebacks", label: "Comebacks", blurb: "≥90% falls that became ≥5× rises" },
  { key: "themes", label: "Themes", blurb: "Equal-weight thematic baskets" },
];

export function isResearchTab(value: string | null | undefined): value is ResearchTab {
  return value === "points" || value === "multibaggers" || value === "comebacks" || value === "themes";
}

// ---------------------------------------------------------------------------
// Freshness / archive metadata
// ---------------------------------------------------------------------------

export interface ResearchArchiveInfo {
  equity_rows?: number;
  equity_symbols?: number;
  start?: string;
  end?: string;
  equity_bytes?: number | null;
  index_bytes?: number | null;
  equity_sha256?: string | null;
  index_sha256?: string | null;
  built_at?: string | null;
  duckdb_version?: string;
  survivorship_bias?: boolean;
}

export interface ResearchFreshnessDetails {
  archive?: ResearchArchiveInfo;
  counts?: Record<string, number>;
  data_point_dates?: string[];
  theme_count?: number;
  formula_version?: string;
  note?: string;
  error?: string;
}

export interface StudySnapshotMeta {
  as_of_date: string;
  methodology_version: string;
  generated_at: string | null;
  caveats: string;
}

// ---------------------------------------------------------------------------
// Data Points
// ---------------------------------------------------------------------------

export interface DataPointPoint {
  d: string;
  v?: number;
  index?: number;
  dma?: number;
}

export interface DataPointItem {
  label: string;
  value: number;
  win_rate_pct?: number;
  count?: number;
  partial?: boolean;
}

export interface DataPointData {
  points?: DataPointPoint[];
  items?: DataPointItem[];
  zones?: number[];
  unit?: string;
  positive_negative?: boolean;
  breadth_up?: number;
  total?: number;
  highlight?: string;
  current_pct?: number;
  max_drawdown_pct?: number;
  max_drawdown_date?: string;
  ath_date?: string;
  pct_above?: number;
  latest_above?: boolean;
  gap_pct?: number;
  percentile?: number;
  change_pct?: number;
}

export type DataPointKind = "drawdown_zone" | "hbar" | "column" | "dma_line" | "ratio_line" | string;

export interface DataPointCard {
  id: string;
  kind: DataPointKind;
  rule: string;
  title: string;
  subtitle: string;
  insight: string;
  source_label: "Calculated" | "Sourced" | string;
  formula: string;
  data: DataPointData;
}

export interface DataPointDay {
  date: string;
  cards: DataPointCard[];
}

// ---------------------------------------------------------------------------
// Multibaggers
// ---------------------------------------------------------------------------

export interface MultibaggerTraits {
  above_200dma: boolean | null;
  within_20pct_high: boolean | null;
  positive_12m: boolean | null;
  volume_surge: boolean | null;
  volatility_60d_pct: number | null;
  prior_drawdown_pct: number | null;
}

export interface MultibaggerEpisode {
  symbol: string;
  company_name: string;
  sector: string;
  entry_date: string;
  exit_date: string;
  years: number;
  entry_close: number;
  exit_close: number;
  multiple: number;
  peak_multiple: number;
  peak_date: string;
  max_drawdown_pct: number;
  years_to_5x: number | null;
  years_to_10x: number | null;
  benchmark_return_pct: number | null;
  benchmark_multiple: number | null;
  sessions: number;
  traits: MultibaggerTraits;
}

export interface TraitRow {
  key: string;
  label: string;
  format: "pct" | "num" | "int";
  baseline: number | null;
  five_to_ten: number | null;
  ten_plus: number | null;
}

export interface WaveItem {
  label: string;
  episodes: number;
  episodes_10x: number;
}

export interface SectorEpisodeRow {
  sector: string;
  episodes: number;
  episodes_10x: number;
  stocks: number;
}

export interface MultibaggerSummary {
  universe_stocks: number;
  archive_start: string;
  archive_end: string;
  stocks_with_5y_window: number;
  windows: number;
  windows_5x: number;
  windows_10x: number;
  base_rate_5x_pct: number | null;
  base_rate_10x_pct: number | null;
  episodes_5x: number;
  episodes_10x: number;
  unique_stocks_5x: number;
  unique_stocks_10x: number;
  median_multiple: number | null;
  median_peak_multiple: number | null;
  median_years_to_5x: number | null;
  median_max_drawdown_pct: number | null;
  median_episode_benchmark_pct: number | null;
  benchmark_symbol: string;
  benchmark_trailing: { "1y"?: number | null; "3y"?: number | null; "5y"?: number | null } | null;
  threshold: number;
  ten_threshold: number;
  window_years: number;
  wave: WaveItem[];
  sectors: SectorEpisodeRow[];
  sector_labeled_stocks?: number;
  sector_coverage_pct?: number;
  episodes_classified?: number;
  episodes_unclassified?: number;
  trait_table: TraitRow[];
  rows_truncated: boolean;
  rows_total: number;
  formula: string;
}

// ---------------------------------------------------------------------------
// Comebacks
// ---------------------------------------------------------------------------

export interface ComebackRow {
  symbol: string;
  company_name: string;
  sector: string;
  peak_date: string;
  peak_close: number;
  trough_date: string;
  trough_close: number;
  fall_pct: number;
  fall_years: number;
  reclaim_date: string;
  base_weeks: number;
  reclaim_gain_pct: number;
  rise_multiple: number;
  rise_pct: number;
  high_date: string;
  high_close: number;
  rise_years: number;
  old_peak_status: string;
  reclaimed_old_peak: boolean;
  latest_date: string;
  latest_close: number;
  off_high_pct: number;
  peak_at_archive_start: boolean;
  sessions: number;
}

export interface ComebackMarker {
  d: string;
  c: number;
}

export interface ComebackCase {
  symbol: string;
  company_name: string;
  sector: string;
  rise_multiple?: number;
  fall_pct?: number;
  base_weeks?: number;
  old_peak_status?: string;
  peak_date?: string;
  trough_date?: string;
  reclaim_date?: string;
  high_date?: string;
  peak_close?: number;
  trough_close?: number;
  high_close?: number;
  latest_close?: number;
  latest_date?: string;
  off_high_pct?: number;
  narrative: string;
  points: Array<{ d: string; c: number }>;
  markers: Partial<Record<"peak" | "trough" | "reclaim" | "high", ComebackMarker>>;
  as_of: string;
}

export interface ComebackSummary {
  archive_stocks: number;
  archive_start: string;
  archive_end: string;
  stocks_with_90pct_fall: number;
  comebacks: number;
  share_of_fallers_recovered_pct: number | null;
  median_fall_pct: number | null;
  median_rise_multiple: number | null;
  median_base_weeks: number | null;
  median_rise_years: number | null;
  reclaimed_old_peak_count: number;
  reclaimed_old_peak_pct: number | null;
  rise_distribution: Array<{ label: string; count: number }>;
  sector_breakdown: Array<{ sector: string; comebacks: number }>;
  drawdown_threshold_pct: number;
  rise_threshold: number;
  stage2_rule: string;
  rows_total: number;
  rows_truncated: boolean;
  formula: string;
  case_cards: ComebackCase[];
}

// ---------------------------------------------------------------------------
// Thematic baskets
// ---------------------------------------------------------------------------

export interface ThemePeriodStat {
  return_pct: number | null;
  coverage: number;
  total: number;
}

export interface ThemePeriods {
  ytd?: ThemePeriodStat;
  y1?: ThemePeriodStat;
  y3?: ThemePeriodStat;
  y5?: ThemePeriodStat;
}

export interface ThemeHolding {
  symbol: string;
  company_name?: string;
  sector?: string | null;
  available?: boolean;
  missing_reason?: string;
  latest_date?: string | null;
  latest_close?: number;
  ytd_pct?: number | null;
  ytd_base_date?: string | null;
  y1_pct?: number | null;
  y1_base_date?: string | null;
  y3_pct?: number | null;
  y3_base_date?: string | null;
  y5_pct?: number | null;
  y5_base_date?: string | null;
}

export interface ThemeComputedPayload {
  theme_id?: number;
  slug: string;
  name: string;
  description?: string | null;
  is_preset: boolean;
  symbols: string[];
  coverage: number;
  periods: ThemePeriods;
  leaders: ThemeHolding[];
  laggards: ThemeHolding[];
  archive_end?: string;
}

export interface ThemeView {
  slug: string;
  name: string;
  description: string | null;
  isPreset: boolean;
  symbols: string[];
  /** True when a computed research_studies snapshot exists for this basket. */
  computed: boolean;
  asOfDate: string | null;
  generatedAt: string | null;
  payload: ThemeComputedPayload | null;
  holdings: ThemeHolding[];
}

// ---------------------------------------------------------------------------
// Formatters
// ---------------------------------------------------------------------------

export function fmtMultiple(n: number | null | undefined, digits?: number): string {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
  const v = Number(n);
  const d = digits ?? (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2);
  return `${v.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}×`;
}

export function fmtMb(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(Number(bytes))) return "—";
  const n = Number(bytes);
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function fmtInrPrice(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
  const v = Number(n);
  const digits = Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 100 ? 1 : 2;
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function traitLabel(row: TraitRow, key: "baseline" | "five_to_ten" | "ten_plus"): string {
  const v = row[key];
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  if (row.format === "pct") return `${Number(v).toFixed(1)}%`;
  if (row.format === "int") return Number(v).toLocaleString("en-IN");
  return `${Number(v).toFixed(1)}%`;
}

export function signedTone(n: number | null | undefined): "pos" | "neg" | "neutral" {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "neutral";
  return Number(n) > 0 ? "pos" : Number(n) < 0 ? "neg" : "neutral";
}
