import { Pool, type QueryResultRow } from "pg";

declare global {
  // eslint-disable-next-line no-var
  var __alphadeskPool: Pool | undefined;
}

export function getDatabaseUrl(): string | null {
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) return null;
  // Strip SQLAlchemy `+psycopg` dialect tag if user shared the exact same string
  return raw.replace(/^postgresql\+psycopg:\/\//, "postgresql://").replace(/^postgres:\/\//, "postgresql://");
}

export function isDatabaseConfigured(): boolean {
  return getDatabaseUrl() !== null;
}

function getPool(): Pool {
  if (!global.__alphadeskPool) {
    const connectionString = getDatabaseUrl();
    if (!connectionString) {
      throw new Error("DATABASE_URL is not configured.");
    }
    const isLocal = connectionString.includes("localhost") || connectionString.includes("127.0.0.1");
    global.__alphadeskPool = new Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
      ssl: isLocal ? false : { rejectUnauthorized: false },
    });
  }
  return global.__alphadeskPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const pool = getPool();
  const res = await pool.query<T>(text, params);
  return res.rows;
}

export interface DbCheckResult {
  configured: boolean;
  connected: boolean;
  error?: string;
}

/**
 * Synchronous, no-round-trip DB status for read paths.
 *
 * Pages and read APIs used to `await checkDb()` (a `SELECT 1`) before starting
 * their real queries, which put an extra sequential Neon round-trip in front
 * of every page load. Use this instead and let the real query surface any
 * connection failure through its own try/catch. `checkDb()` remains available
 * for an explicit probe when that is the point.
 */
export function configuredDbStatus(): DbCheckResult {
  if (!isDatabaseConfigured()) {
    return { configured: false, connected: false, error: "DATABASE_URL is not set in web/.env.local" };
  }
  return { configured: true, connected: true };
}

export async function checkDb(): Promise<DbCheckResult> {
  if (!isDatabaseConfigured()) {
    return { configured: false, connected: false, error: "DATABASE_URL is not set in web/.env.local" };
  }
  try {
    await query("SELECT 1 AS ok");
    return { configured: true, connected: true };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      error: err instanceof Error ? err.message : "Database connection failed",
    };
  }
}
