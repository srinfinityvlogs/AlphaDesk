import type { QueryResultRow } from "pg";
import { query } from "./db";
import { cachedRead } from "./cache";
import type {
  ComebackCase,
  ComebackRow,
  ComebackSummary,
  DataPointCard,
  DataPointDay,
  MultibaggerEpisode,
  MultibaggerSummary,
  StudySnapshotMeta,
  ThemeComputedPayload,
  ThemeHolding,
  ThemeView,
} from "./research";

/**
 * Server-only data access for Phase 6 Market Data studies (`study_v1.0`).
 *
 * All study numbers are pre-computed by the local DuckDB/Parquet runner and stored as
 * snapshots in `research_studies`. The web app only reads them — it never recomputes a
 * study in the browser. Theme baskets can be curated here (`theme_baskets`), but their
 * returns stay `Pending Update` until `alphadesk run-studies` runs on the Mac.
 */

interface RawStudyRow {
  study_type: string;
  study_key: string;
  as_of_date: string;
  methodology_version: string;
  summary_json: unknown;
  rows_json: unknown;
  caveats_text: string;
  generated_at: string | null;
}

const STUDY_COLUMNS = `
  study_type, study_key, as_of_date::text AS as_of_date, methodology_version,
  summary_json, rows_json, caveats_text,
  to_char(generated_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD"T"HH24:MI:SS') || '+05:30' AS generated_at
`;

function metaOf(row: RawStudyRow | undefined | null): StudySnapshotMeta | null {
  if (!row) return null;
  return {
    as_of_date: row.as_of_date,
    methodology_version: row.methodology_version,
    generated_at: row.generated_at,
    caveats: row.caveats_text,
  };
}

function isUndefinedTable(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "42P01";
}

async function safeQuery<T extends QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  try {
    return await query<T>(text, params);
  } catch (err) {
    if (isUndefinedTable(err)) return [];
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Data Points
// ---------------------------------------------------------------------------

async function getDataPointDaysImpl(): Promise<{ days: DataPointDay[]; meta: StudySnapshotMeta | null }> {
  const rows = await safeQuery<RawStudyRow>(
    `SELECT ${STUDY_COLUMNS} FROM research_studies
     WHERE study_type = 'DATA_POINTS'
     ORDER BY as_of_date ASC`,
  );
  const days: DataPointDay[] = rows.map((r) => ({
    date: r.as_of_date,
    cards: Array.isArray(r.rows_json) ? (r.rows_json as DataPointCard[]) : [],
  }));
  return { days, meta: metaOf(rows[rows.length - 1]) };
}

// ---------------------------------------------------------------------------
// Multibaggers
// ---------------------------------------------------------------------------

export interface MultibaggerStudy {
  summary: MultibaggerSummary;
  rows: MultibaggerEpisode[];
  meta: StudySnapshotMeta | null;
}

async function getMultibaggersImpl(): Promise<MultibaggerStudy | null> {
  const rows = await safeQuery<RawStudyRow>(
    `SELECT ${STUDY_COLUMNS} FROM research_studies WHERE study_key = 'multibaggers' LIMIT 1`,
  );
  const row = rows[0];
  if (!row) return null;
  return {
    summary: row.summary_json as MultibaggerSummary,
    rows: Array.isArray(row.rows_json) ? (row.rows_json as MultibaggerEpisode[]) : [],
    meta: metaOf(row),
  };
}

// ---------------------------------------------------------------------------
// Comebacks
// ---------------------------------------------------------------------------

export interface ComebackStudy {
  summary: ComebackSummary;
  cases: ComebackCase[];
  rows: ComebackRow[];
  meta: StudySnapshotMeta | null;
}

async function getComebacksImpl(): Promise<ComebackStudy | null> {
  const rows = await safeQuery<RawStudyRow>(
    `SELECT ${STUDY_COLUMNS} FROM research_studies WHERE study_key = 'comebacks' LIMIT 1`,
  );
  const row = rows[0];
  if (!row) return null;
  const summary = row.summary_json as ComebackSummary;
  return {
    summary,
    cases: Array.isArray(summary.case_cards) ? summary.case_cards : [],
    rows: Array.isArray(row.rows_json) ? (row.rows_json as ComebackRow[]) : [],
    meta: metaOf(row),
  };
}

// ---------------------------------------------------------------------------
// Thematic baskets
// ---------------------------------------------------------------------------

interface RawThemeBasket {
  slug: string;
  name: string;
  description: string | null;
  symbols_json: unknown;
  is_preset: boolean;
}

async function getThemesImpl(): Promise<{ themes: ThemeView[]; meta: StudySnapshotMeta | null }> {
  const [baskets, studies] = await Promise.all([
    safeQuery<RawThemeBasket>(
      `SELECT slug, name, description, symbols_json, is_preset
       FROM theme_baskets
       ORDER BY is_preset DESC, theme_id ASC`,
    ),
    safeQuery<RawStudyRow>(
      `SELECT ${STUDY_COLUMNS} FROM research_studies
       WHERE study_type = 'THEME_BASKET'
       ORDER BY as_of_date ASC`,
    ),
  ]);
  const bySlug = new Map<string, RawStudyRow>();
  for (const s of studies) bySlug.set(s.study_key.replace(/^theme:/, ""), s);

  const themes: ThemeView[] = baskets.map((b) => {
    const study = bySlug.get(b.slug);
    const symbols = Array.isArray(b.symbols_json) ? (b.symbols_json as string[]) : [];
    if (!study) {
      return {
        slug: b.slug,
        name: b.name,
        description: b.description,
        isPreset: Boolean(b.is_preset),
        symbols,
        computed: false,
        asOfDate: null,
        generatedAt: null,
        payload: null,
        holdings: [],
      };
    }
    const payload = study.summary_json as ThemeComputedPayload;
    return {
      slug: b.slug,
      name: b.name,
      description: b.description,
      isPreset: Boolean(b.is_preset),
      symbols,
      computed: true,
      asOfDate: study.as_of_date,
      generatedAt: study.generated_at,
      payload,
      holdings: Array.isArray(study.rows_json) ? (study.rows_json as ThemeHolding[]) : [],
    };
  });

  const last = studies[studies.length - 1];
  return { themes, meta: metaOf(last) };
}

// ---------------------------------------------------------------------------
// Custom theme curation (writes to theme_baskets; computation happens in the engine)
// ---------------------------------------------------------------------------

export class ThemeError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ThemeError";
    this.status = status;
  }
}

const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&-]{0,23}$/;

export function slugifyTheme(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function parseThemeSymbols(input: unknown): string[] {
  const raw = Array.isArray(input) ? input.map(String) : String(input ?? "").split(/[\s,;]+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw) {
    const sym = part.trim().toUpperCase();
    if (!sym || seen.has(sym)) continue;
    if (!SYMBOL_RE.test(sym)) throw new ThemeError(`"${part.trim()}" is not a valid NSE symbol.`);
    seen.add(sym);
    out.push(sym);
  }
  return out;
}

export async function addCustomTheme(input: {
  name: unknown;
  symbols: unknown;
  description?: unknown;
}): Promise<{ slug: string; name: string; symbols: string[]; updated: boolean }> {
  const name = String(input.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 3 || name.length > 60) throw new ThemeError("Theme name must be 3–60 characters.");
  const slug = slugifyTheme(name);
  if (!slug) throw new ThemeError("Theme name must contain letters or digits.");
  const symbols = parseThemeSymbols(input.symbols);
  if (symbols.length < 2) throw new ThemeError("A theme needs at least 2 distinct NSE symbols.");
  if (symbols.length > 30) throw new ThemeError("A custom theme can hold at most 30 symbols.");
  const descriptionRaw = input.description === undefined || input.description === null ? "" : String(input.description).trim();
  const description = descriptionRaw ? descriptionRaw.slice(0, 400) : null;

  const known = await query<{ symbol: string }>(
    `SELECT symbol FROM stocks WHERE is_active = TRUE AND symbol = ANY($1::text[])`,
    [symbols],
  );
  const knownSet = new Set(known.map((k) => k.symbol));
  const unknown = symbols.filter((s) => !knownSet.has(s));
  if (unknown.length > 0) {
    throw new ThemeError(`Unknown or inactive NSE symbol${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}.`);
  }

  const existing = await query<{ theme_id: number; is_preset: boolean }>(
    `SELECT theme_id, is_preset FROM theme_baskets WHERE slug = $1`,
    [slug],
  );
  if (existing[0]?.is_preset) {
    throw new ThemeError(`"${slug}" is a preset theme and cannot be replaced. Choose another name.`, 409);
  }

  if (existing[0]) {
    await query(
      `UPDATE theme_baskets
       SET name = $2, description = $3, symbols_json = $4::json, updated_at = NOW()
       WHERE theme_id = $1`,
      [existing[0].theme_id, name, description, JSON.stringify(symbols)],
    );
    // The old computed snapshot no longer matches the holdings — hide it until the engine recomputes.
    await query(`DELETE FROM research_studies WHERE study_key = $1`, [`theme:${slug}`]);
    return { slug, name, symbols, updated: true };
  }

  await query(
    `INSERT INTO theme_baskets (slug, name, description, symbols_json, is_preset, created_at, updated_at)
     VALUES ($1, $2, $3, $4::json, FALSE, NOW(), NOW())`,
    [slug, name, description, JSON.stringify(symbols)],
  );
  return { slug, name, symbols, updated: false };
}

export async function removeCustomTheme(slug: string): Promise<boolean> {
  const rows = await query<{ theme_id: number; is_preset: boolean }>(
    `SELECT theme_id, is_preset FROM theme_baskets WHERE slug = $1`,
    [slug],
  );
  const row = rows[0];
  if (!row) return false;
  if (row.is_preset) throw new ThemeError("Preset themes cannot be removed. Remove only custom themes.", 400);
  await query(`DELETE FROM theme_baskets WHERE theme_id = $1`, [row.theme_id]);
  await query(`DELETE FROM research_studies WHERE study_key = $1`, [`theme:${slug}`]);
  return true;
}

// Cached read models (see lib/cache.ts). Personal data is never cached.
export const getDataPointDays = cachedRead("getDataPointDays", 300, getDataPointDaysImpl);
export const getMultibaggers = cachedRead("getMultibaggers", 300, getMultibaggersImpl);
export const getComebacks = cachedRead("getComebacks", 300, getComebacksImpl);
export const getThemes = cachedRead("getThemes", 60, getThemesImpl);
