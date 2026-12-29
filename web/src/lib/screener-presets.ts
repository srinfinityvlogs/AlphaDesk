/**
 * Saved custom-screener presets — pure helpers shared by the API layer and the client UI.
 *
 * A saved preset is just a name plus the same 10 optional AND filters the custom builder
 * already uses (`CustomFilters`). Nothing here touches the database.
 */

import {
  EMPTY_FILTERS,
  SIZE_OPTIONS,
  STAGE_OPTIONS,
  countActiveFilters,
  customFiltersToQuery,
  type CustomFilters,
} from "./stocks";

export const PRESET_NAME_MAX = 80;
export const PRESET_MAX = 50;

export interface ScreenerPresetRow {
  preset_id: number;
  name: string;
  filters: CustomFilters;
  /** Number of active filters (1–10); never 0 for a saved preset. */
  filterCount: number;
  /** IST wall-clock stamp `YYYY-MM-DD HH:MM` formatted by Postgres. */
  created_at: string;
  updated_at: string;
}

export interface PresetNameResult {
  name: string | null;
  error: string | null;
}

/** Trim, collapse runs of whitespace and validate a preset name (1–80 chars). */
export function validatePresetName(raw: unknown): PresetNameResult {
  if (typeof raw !== "string") {
    return { name: null, error: "Preset name must be text." };
  }
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) return { name: null, error: "Enter a name for the preset." };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    return { name: null, error: "Preset name contains unsupported control characters." };
  }
  if (name.length > PRESET_NAME_MAX) {
    return { name: null, error: `Preset name is too long (max ${PRESET_NAME_MAX} characters).` };
  }
  return { name, error: null };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isBlank(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === "string" && v.trim() === "");
}

/** Strict numeric read for saving: returns `{ value }` or `{ error }`. */
function strictNumber(
  raw: unknown,
  label: string,
  opts: { min?: number; max?: number; integer?: boolean } = {},
): { value: number | null; error: string | null } {
  if (isBlank(raw)) return { value: null, error: null };
  let n: number;
  if (typeof raw === "number") {
    n = raw;
  } else if (typeof raw === "string") {
    const s = raw.trim().replace(/,/g, "");
    if (!s) return { value: null, error: null };
    n = Number(s);
  } else {
    return { value: null, error: `${label} must be a number.` };
  }
  if (!Number.isFinite(n)) return { value: null, error: `${label} must be a number.` };
  if (opts.integer && !Number.isInteger(n)) {
    return { value: null, error: `${label} must be a whole number.` };
  }
  if (opts.min !== undefined && n < opts.min) {
    return { value: null, error: `${label} must be at least ${opts.min}.` };
  }
  if (opts.max !== undefined && n > opts.max) {
    return { value: null, error: `${label} cannot exceed ${opts.max}.` };
  }
  return { value: n, error: null };
}

function option<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  label: string,
): { value: T | null; error: string | null } {
  if (isBlank(raw)) return { value: null, error: null };
  if (typeof raw !== "string" || !(allowed as readonly string[]).includes(raw.trim())) {
    return { value: null, error: `${label} must be one of: ${allowed.join(", ")}.` };
  }
  return { value: raw.trim() as T, error: null };
}

export interface PresetFiltersResult {
  filters: CustomFilters;
  error: string | null;
}

/**
 * Validate and normalize a `filters_json` payload for saving. All 10 fields are optional;
 * bounds mirror the custom-builder inputs, and at least one active filter is required so a
 * saved preset always means something narrower than the whole universe.
 */
export function validatePresetFilters(raw: unknown): PresetFiltersResult {
  const empty: CustomFilters = { ...EMPTY_FILTERS };
  if (!isPlainObject(raw)) {
    return { filters: empty, error: "Filters must be an object of custom-screener values." };
  }
  const errors: string[] = [];

  const rs = strictNumber(raw.rsMin, "RS rank", { min: 1, max: 99 });
  errors.push(rs.error ?? "");
  const n52 = strictNumber(raw.near52w, "Within % of 52W high", { min: 0, max: 100 });
  errors.push(n52.error ?? "");
  const nAth = strictNumber(raw.nearAth, "Within % of loaded-history high", { min: 0, max: 100 });
  errors.push(nAth.error ?? "");

  let sectorId: number | null = null;
  if (!isBlank(raw.sectorId)) {
    const sec = strictNumber(raw.sectorId, "Sector", { min: 1, integer: true });
    errors.push(sec.error ?? "");
    sectorId = sec.value;
  }

  const size = option(raw.size, SIZE_OPTIONS, "Company size");
  errors.push(size.error ?? "");
  const minAt20 = strictNumber(raw.minAt20, "Min 20D turnover", { min: 0 });
  errors.push(minAt20.error ?? "");
  const minVolume = strictNumber(raw.minVolume, "Min daily volume", { min: 0 });
  errors.push(minVolume.error ?? "");
  const stage = option(raw.stage, STAGE_OPTIONS, "Trend stage");
  errors.push(stage.error ?? "");
  const rsiMin = strictNumber(raw.rsiMin, "RSI from", { min: 0, max: 100 });
  errors.push(rsiMin.error ?? "");
  const rsiMax = strictNumber(raw.rsiMax, "RSI to", { min: 0, max: 100 });
  errors.push(rsiMax.error ?? "");

  if (rsiMin.value !== null && rsiMax.value !== null && rsiMin.value > rsiMax.value) {
    errors.push("RSI lower bound cannot be greater than the RSI upper bound.");
  }

  const filters: CustomFilters = {
    rsMin: rs.value,
    near52w: n52.value,
    nearAth: nAth.value,
    sectorId,
    size: size.value,
    minAt20: minAt20.value,
    minVolume: minVolume.value,
    stage: stage.value,
    rsiMin: rsiMin.value,
    rsiMax: rsiMax.value,
  };
  const realErrors = errors.filter(Boolean);
  if (realErrors.length > 0) return { filters: empty, error: realErrors[0] };
  if (countActiveFilters(filters) === 0) {
    return { filters: empty, error: "Add at least one filter before saving a preset." };
  }
  return { filters, error: null };
}

function tolerantNumber(raw: unknown, opts: { min?: number; max?: number; integer?: boolean } = {}): number | null {
  if (isBlank(raw)) return null;
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim().replace(/,/g, "")) : NaN;
  if (!Number.isFinite(n)) return null;
  if (opts.integer && !Number.isInteger(n)) return null;
  if (opts.min !== undefined && n < opts.min) return null;
  if (opts.max !== undefined && n > opts.max) return null;
  return n;
}

/**
 * Tolerant reader for stored `filters_json` (object or JSON string). Unknown keys are ignored,
 * out-of-range values become null rather than throwing — reads never break the page.
 */
export function parseStoredPresetFilters(raw: unknown): CustomFilters {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      obj = null;
    }
  }
  if (!isPlainObject(obj)) return { ...EMPTY_FILTERS };
  const sizeRaw = typeof obj.size === "string" ? obj.size.trim() : "";
  const stageRaw = typeof obj.stage === "string" ? obj.stage.trim() : "";
  const filters: CustomFilters = {
    rsMin: tolerantNumber(obj.rsMin, { min: 1, max: 99 }),
    near52w: tolerantNumber(obj.near52w, { min: 0, max: 100 }),
    nearAth: tolerantNumber(obj.nearAth, { min: 0, max: 100 }),
    sectorId: tolerantNumber(obj.sectorId, { min: 1, integer: true }),
    size: (SIZE_OPTIONS as readonly string[]).includes(sizeRaw) ? sizeRaw : null,
    minAt20: tolerantNumber(obj.minAt20, { min: 0 }),
    minVolume: tolerantNumber(obj.minVolume, { min: 0 }),
    stage: (STAGE_OPTIONS as readonly string[]).includes(stageRaw) ? stageRaw : null,
    rsiMin: tolerantNumber(obj.rsiMin, { min: 0, max: 100 }),
    rsiMax: tolerantNumber(obj.rsiMax, { min: 0, max: 100 }),
  };
  if (filters.rsiMin !== null && filters.rsiMax !== null && filters.rsiMin > filters.rsiMax) {
    return { ...filters, rsiMin: null, rsiMax: null };
  }
  return filters;
}

/** Link that opens the custom screen pre-filled with a saved preset's filters. */
export function presetApplyHref(filters: CustomFilters): string {
  const qs = customFiltersToQuery(filters);
  return qs ? `/screeners?view=custom&${qs}` : "/screeners?view=custom";
}

export function countPresetFilters(filters: CustomFilters): number {
  return countActiveFilters(filters);
}
