import { query } from "./db";
import {
  PRESET_MAX,
  countPresetFilters,
  parseStoredPresetFilters,
  validatePresetFilters,
  validatePresetName,
  type ScreenerPresetRow,
} from "./screener-presets";

/**
 * Server-only data access for saved custom-screener presets (`screener_presets`).
 *
 * Single-owner workspace: no auth, no sharing. Names are unique case-insensitively and the
 * number of saved presets is capped at PRESET_MAX. If the additive Phase 8 table has not been
 * created yet the list helpers report `available: false` instead of throwing; write helpers
 * answer 503 with an explicit `alphadesk init-db` instruction.
 */

export class PresetError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "PresetError";
    this.status = status;
  }
}

function pgCode(err: unknown): string | null {
  if (typeof err !== "object" || err === null) return null;
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

function isUndefinedTable(err: unknown): boolean {
  return pgCode(err) === "42P01";
}

const MISSING_TABLE_MESSAGE =
  "Saved presets are not available yet: the screener_presets table is missing. Run `alphadesk init-db` (additive) and reload.";

interface RawPresetRow {
  preset_id: number | string;
  name: string;
  filters_json: unknown;
  created_at: string;
  updated_at: string;
}

const PRESET_SELECT = `
  SELECT preset_id, name, filters_json,
         to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS created_at,
         to_char(updated_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS updated_at
  FROM screener_presets
`;

function toRow(raw: RawPresetRow): ScreenerPresetRow {
  const filters = parseStoredPresetFilters(raw.filters_json);
  return {
    preset_id: Number(raw.preset_id),
    name: String(raw.name),
    filters,
    filterCount: countPresetFilters(filters),
    created_at: String(raw.created_at),
    updated_at: String(raw.updated_at),
  };
}

function parseId(raw: unknown): number {
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : NaN;
  if (!Number.isInteger(n) || n <= 0) throw new PresetError("Invalid preset id.", 400);
  return n;
}

/** Every saved preset (most recently updated first). Never throws on a missing table. */
export async function listSavedPresets(): Promise<{
  presets: ScreenerPresetRow[];
  available: boolean;
}> {
  try {
    const rows = await query<RawPresetRow>(`${PRESET_SELECT} ORDER BY updated_at DESC, preset_id DESC`);
    return { presets: rows.map(toRow), available: true };
  } catch (err) {
    if (isUndefinedTable(err)) return { presets: [], available: false };
    throw err;
  }
}

export async function getSavedPresets(): Promise<ScreenerPresetRow[]> {
  return (await listSavedPresets()).presets;
}

async function getPresetRow(id: number): Promise<ScreenerPresetRow | null> {
  const rows = await query<RawPresetRow>(`${PRESET_SELECT} WHERE preset_id = $1 LIMIT 1`, [id]);
  return rows[0] ? toRow(rows[0]) : null;
}

async function assertSectorExists(sectorId: number | null): Promise<void> {
  if (sectorId === null) return;
  const rows = await query<{ ok: number }>(
    `SELECT 1 AS ok FROM sectors WHERE sector_id = $1 LIMIT 1`,
    [sectorId],
  );
  if (!rows[0]) throw new PresetError("That sector does not exist in the stored sector list.", 400);
}

async function assertNameAvailable(name: string, excludeId: number | null): Promise<void> {
  const rows =
    excludeId === null
      ? await query<{ preset_id: number }>(
          `SELECT preset_id FROM screener_presets WHERE LOWER(name) = LOWER($1) LIMIT 1`,
          [name],
        )
      : await query<{ preset_id: number }>(
          `SELECT preset_id FROM screener_presets WHERE LOWER(name) = LOWER($1) AND preset_id <> $2 LIMIT 1`,
          [name, excludeId],
        );
  if (rows[0]) {
    throw new PresetError(`A saved preset named "${name}" already exists. Pick another name.`, 409);
  }
}

/** Save the current custom filters as a named preset. */
export async function createPreset(input: {
  name?: unknown;
  filters?: unknown;
}): Promise<ScreenerPresetRow> {
  const nameCheck = validatePresetName(input.name);
  if (nameCheck.error || !nameCheck.name) throw new PresetError(nameCheck.error ?? "Invalid preset name.", 400);
  const name = nameCheck.name;

  const filterCheck = validatePresetFilters(input.filters);
  if (filterCheck.error) throw new PresetError(filterCheck.error, 400);
  const filters = filterCheck.filters;
  await assertSectorExists(filters.sectorId);

  try {
    const countRows = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM screener_presets`);
    if (Number(countRows[0]?.n ?? 0) >= PRESET_MAX) {
      throw new PresetError(
        `Saved-preset limit reached (${PRESET_MAX}). Delete a preset before saving another.`,
        409,
      );
    }
    await assertNameAvailable(name, null);
    const inserted = await query<{ preset_id: number }>(
      `INSERT INTO screener_presets (name, filters_json, created_at, updated_at)
       VALUES ($1, $2::json, NOW(), NOW())
       RETURNING preset_id`,
      [name, JSON.stringify(filters)],
    );
    const row = await getPresetRow(Number(inserted[0]?.preset_id));
    if (!row) throw new PresetError("Preset was saved but could not be read back.", 500);
    return row;
  } catch (err) {
    if (err instanceof PresetError) throw err;
    if (pgCode(err) === "23505") {
      throw new PresetError(`A saved preset named "${name}" already exists. Pick another name.`, 409);
    }
    if (isUndefinedTable(err)) throw new PresetError(MISSING_TABLE_MESSAGE, 503);
    throw err;
  }
}

/** Rename a preset and/or replace its filters. Returns null when the id does not exist. */
export async function updatePreset(
  rawId: unknown,
  input: { name?: unknown; filters?: unknown },
): Promise<ScreenerPresetRow | null> {
  const id = parseId(rawId);
  const hasName = Object.prototype.hasOwnProperty.call(input, "name");
  const hasFilters = Object.prototype.hasOwnProperty.call(input, "filters");
  if (!hasName && !hasFilters) {
    throw new PresetError("Send a new name, new filters, or both.", 400);
  }

  let name: string | null = null;
  if (hasName) {
    const check = validatePresetName(input.name);
    if (check.error || !check.name) throw new PresetError(check.error ?? "Invalid preset name.", 400);
    name = check.name;
  }
  let filters: ReturnType<typeof validatePresetFilters>["filters"] | null = null;
  if (hasFilters) {
    const check = validatePresetFilters(input.filters);
    if (check.error) throw new PresetError(check.error, 400);
    filters = check.filters;
    await assertSectorExists(filters.sectorId);
  }

  try {
    const existing = await getPresetRow(id);
    if (!existing) return null;
    if (name !== null) await assertNameAvailable(name, id);

    if (name !== null && filters !== null) {
      await query(
        `UPDATE screener_presets
            SET name = $2, filters_json = $3::json, updated_at = NOW()
          WHERE preset_id = $1`,
        [id, name, JSON.stringify(filters)],
      );
    } else if (name !== null) {
      await query(
        `UPDATE screener_presets SET name = $2, updated_at = NOW() WHERE preset_id = $1`,
        [id, name],
      );
    } else if (filters !== null) {
      await query(
        `UPDATE screener_presets SET filters_json = $2::json, updated_at = NOW() WHERE preset_id = $1`,
        [id, JSON.stringify(filters)],
      );
    }
    return await getPresetRow(id);
  } catch (err) {
    if (err instanceof PresetError) throw err;
    if (pgCode(err) === "23505") {
      throw new PresetError(
        `A saved preset named "${name ?? ""}" already exists. Pick another name.`,
        409,
      );
    }
    if (isUndefinedTable(err)) throw new PresetError(MISSING_TABLE_MESSAGE, 503);
    throw err;
  }
}

/** Delete a saved preset. Returns false when the id does not exist. */
export async function deletePreset(rawId: unknown): Promise<boolean> {
  const id = parseId(rawId);
  try {
    const rows = await query<{ preset_id: number }>(
      `DELETE FROM screener_presets WHERE preset_id = $1 RETURNING preset_id`,
      [id],
    );
    return Boolean(rows[0]);
  } catch (err) {
    if (isUndefinedTable(err)) throw new PresetError(MISSING_TABLE_MESSAGE, 503);
    throw err;
  }
}
