/**
 * F&O Live Map + Chart Portal — server-side data access.
 * Never import this file from a client component (it imports ./db).
 *
 * Everything here is shared EOD data, so reads go through cachedRead
 * (300s, `alphadesk-eod` tag → instant revalidation after ingest applies).
 * The watchlist universe is personal and is fetched client-side from the
 * existing /api/watchlist instead — never cached here.
 */

import { query } from "./db";
import { cachedRead, EOD_CACHE_SECONDS } from "./cache";
import { FNO_LIST_AS_OF, FNO_SYMBOLS } from "./fno";
import { getScreenerUniverse } from "./stocks-server";
import { SCREENER_PRESETS } from "./stocks";
import type {
  LiveMapPayload,
  LiveMapRow,
  PortalBar,
  PortalChartPayload,
  PortalSymbolRow,
  PortalUniverseKind,
  PortalUniverseOptions,
} from "./map-portal";

const MAINBOARD_SERIES = ["EQ", "BE", "BZ"];

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
const r2 = (v: unknown): number | null => {
  const x = numOrNull(v);
  return x === null ? null : Math.round(x * 100) / 100;
};

/* ---------------------------------------------------------------------------------------
 * Live Map
 * ------------------------------------------------------------------------------------- */

async function getLiveMapImpl(): Promise<LiveMapPayload> {
  const rows = await query<Record<string, unknown>>(
    `
    WITH latest AS (SELECT MAX(trade_date) AS d FROM stock_indicators_daily)
    SELECT s.symbol, s.company_name, sec.name AS sector_name,
           (SELECT d::text FROM latest) AS trade_date,
           dp.close::float8 AS close,
           i.ret_1d::float8 AS ret_1d, i.ret_1w::float8 AS ret_1w,
           i.ret_1m::float8 AS ret_1m, i.rs_rank::float8 AS rs_rank,
           i.rsi_14::float8 AS rsi_14, i.pct_from_52wh::float8 AS pct_from_52wh,
           i.at20_cr::float8 AS at20_cr, i.stage
    FROM stocks s
    JOIN stock_indicators_daily i
      ON i.stock_id = s.stock_id AND i.trade_date = (SELECT d FROM latest)
    JOIN daily_prices dp ON dp.stock_id = s.stock_id AND dp.trade_date = i.trade_date
    LEFT JOIN sectors sec ON sec.sector_id = s.sector_id
    WHERE s.symbol = ANY($1::text[])
      AND s.is_active AND NOT s.is_etf_or_reit AND s.series = ANY($2::text[])
    ORDER BY COALESCE(i.at20_cr, 0) DESC, s.symbol ASC
    `,
    [FNO_SYMBOLS, MAINBOARD_SERIES],
  );

  const mapped: LiveMapRow[] = rows.map((r) => ({
    symbol: String(r.symbol),
    company_name: String(r.company_name ?? ""),
    sector_name: (r.sector_name as string | null) ?? null,
    close: Number(r.close),
    ret_1d: r2(r.ret_1d),
    ret_1w: r2(r.ret_1w),
    ret_1m: r2(r.ret_1m),
    rs_rank: r2(r.rs_rank),
    rsi_14: r2(r.rsi_14),
    pct_from_52wh: r2(r.pct_from_52wh),
    at20_cr: r2(r.at20_cr),
    stage: (r.stage as string | null) ?? null,
  }));
  const present = new Set(mapped.map((r) => r.symbol));

  return {
    tradeDate: rows.length ? String(rows[0].trade_date) : null,
    rows: mapped,
    missing: FNO_SYMBOLS.filter((s) => !present.has(s)),
    fnoListAsOf: FNO_LIST_AS_OF,
  };
}

export const getLiveMap = cachedRead("getLiveMap", EOD_CACHE_SECONDS, getLiveMapImpl);

/* ---------------------------------------------------------------------------------------
 * Portal universes
 * ------------------------------------------------------------------------------------- */

async function getPortalUniverseOptionsImpl(): Promise<PortalUniverseOptions> {
  const [indexRows, sectorRows] = await Promise.all([
    query<{ symbol: string; name: string; n: number }>(
      `
      SELECT idx.symbol, idx.name, COUNT(DISTINCT ic.stock_id)::int AS n
      FROM indices idx
      JOIN index_constituents ic ON ic.index_id = idx.index_id
        AND (ic.effective_to IS NULL OR ic.effective_to >= CURRENT_DATE)
      JOIN stocks s ON s.stock_id = ic.stock_id AND s.is_active
      GROUP BY idx.symbol, idx.name
      HAVING COUNT(DISTINCT ic.stock_id) >= 5
      ORDER BY n DESC, idx.name ASC
      LIMIT 40
      `,
    ),
    query<{ code: string; name: string; n: number }>(
      `
      SELECT sec.code, sec.name, COUNT(*)::int AS n
      FROM sectors sec
      JOIN stocks s ON s.sector_id = sec.sector_id
        AND s.is_active AND NOT s.is_etf_or_reit AND s.series = ANY($1::text[])
      GROUP BY sec.code, sec.name, sec.display_order
      ORDER BY sec.display_order ASC, sec.name ASC
      `,
      [MAINBOARD_SERIES],
    ),
  ]);

  return {
    indices: indexRows.map((r) => ({
      kind: "index" as const,
      id: r.symbol,
      label: r.name,
      count: Number(r.n),
    })),
    sectors: sectorRows.map((r) => ({
      kind: "sector" as const,
      id: r.code,
      label: r.name,
      count: Number(r.n),
    })),
    presets: SCREENER_PRESETS.map((p) => ({
      kind: "preset" as const,
      id: p.id,
      label: p.label,
      count: null,
    })),
  };
}

export const getPortalUniverseOptions = cachedRead(
  "getPortalUniverseOptions",
  EOD_CACHE_SECONDS,
  getPortalUniverseOptionsImpl,
);

const SYMBOL_ROW_SELECT = `
  SELECT s.symbol, s.company_name, sec.name AS sector_name,
         dp.close::float8 AS close, i.ret_1d::float8 AS ret_1d,
         i.rs_rank::float8 AS rs_rank
`;

function mapSymbolRows(rows: Array<Record<string, unknown>>): PortalSymbolRow[] {
  return rows.map((r) => ({
    symbol: String(r.symbol),
    company_name: String(r.company_name ?? ""),
    sector_name: (r.sector_name as string | null) ?? null,
    close: r2(r.close),
    ret_1d: r2(r.ret_1d),
    rs_rank: r2(r.rs_rank),
  }));
}

async function getPortalUniverseImpl(
  kind: PortalUniverseKind,
  id: string,
): Promise<PortalSymbolRow[]> {
  if (kind === "preset") {
    const preset = SCREENER_PRESETS.find((p) => p.id === id);
    if (!preset) return [];
    const universe = await getScreenerUniverse(1);
    return universe
      .filter((r) => preset.test(r))
      .sort((a, b) => (b.rs_rank ?? -1) - (a.rs_rank ?? -1) || a.symbol.localeCompare(b.symbol))
      .slice(0, 150)
      .map((r) => ({
        symbol: r.symbol,
        company_name: r.company_name,
        sector_name: r.sector_name,
        close: r2(r.close),
        ret_1d: r2(r.ret_1d),
        rs_rank: r2(r.rs_rank),
      }));
  }

  if (kind === "index") {
    const rows = await query<Record<string, unknown>>(
      `
      WITH latest AS (SELECT MAX(trade_date) AS d FROM stock_indicators_daily)
      ${SYMBOL_ROW_SELECT}
      FROM indices idx
      JOIN index_constituents ic ON ic.index_id = idx.index_id
        AND (ic.effective_to IS NULL OR ic.effective_to >= CURRENT_DATE)
      JOIN stocks s ON s.stock_id = ic.stock_id AND s.is_active
      LEFT JOIN sectors sec ON sec.sector_id = s.sector_id
      LEFT JOIN stock_indicators_daily i
        ON i.stock_id = s.stock_id AND i.trade_date = (SELECT d FROM latest)
      LEFT JOIN daily_prices dp ON dp.stock_id = s.stock_id AND dp.trade_date = i.trade_date
      WHERE idx.symbol = $1
      ORDER BY i.rs_rank DESC NULLS LAST, i.at20_cr DESC NULLS LAST, s.symbol ASC
      LIMIT 300
      `,
      [id],
    );
    return mapSymbolRows(rows);
  }

  if (kind === "sector") {
    const rows = await query<Record<string, unknown>>(
      `
      WITH latest AS (SELECT MAX(trade_date) AS d FROM stock_indicators_daily)
      ${SYMBOL_ROW_SELECT}
      FROM sectors sec
      JOIN stocks s ON s.sector_id = sec.sector_id
        AND s.is_active AND NOT s.is_etf_or_reit AND s.series = ANY($2::text[])
      JOIN stock_indicators_daily i
        ON i.stock_id = s.stock_id AND i.trade_date = (SELECT d FROM latest)
      LEFT JOIN daily_prices dp ON dp.stock_id = s.stock_id AND dp.trade_date = i.trade_date
      WHERE sec.code = $1 AND COALESCE(i.at20_cr, 0) >= 1
      ORDER BY i.rs_rank DESC NULLS LAST, i.at20_cr DESC NULLS LAST, s.symbol ASC
      LIMIT 300
      `,
      [id, MAINBOARD_SERIES],
    );
    return mapSymbolRows(rows);
  }

  // Watchlist is personal data — served by /api/watchlist, never cached here.
  return [];
}

export const getPortalUniverse = cachedRead(
  "getPortalUniverse",
  EOD_CACHE_SECONDS,
  getPortalUniverseImpl,
);

/* ---------------------------------------------------------------------------------------
 * Portal chart (one symbol: header stats + compact bar tuples incl. RS rank)
 * ------------------------------------------------------------------------------------- */

async function getPortalChartImpl(symbol: string): Promise<PortalChartPayload | null> {
  const head = await query<Record<string, unknown>>(
    `
    SELECT s.stock_id, s.symbol, s.company_name, sec.name AS sector_name,
           i.trade_date::text AS trade_date, dp.close::float8 AS close,
           i.ret_1d::float8 AS ret_1d, i.ret_1w::float8 AS ret_1w,
           i.ret_1m::float8 AS ret_1m, i.ret_3m::float8 AS ret_3m,
           i.rs_rank::float8 AS rs_rank, i.rsi_14::float8 AS rsi_14,
           i.pct_from_52wh::float8 AS pct_from_52wh, i.at20_cr::float8 AS at20_cr,
           i.stage
    FROM stocks s
    LEFT JOIN sectors sec ON sec.sector_id = s.sector_id
    LEFT JOIN LATERAL (
      SELECT * FROM stock_indicators_daily si
      WHERE si.stock_id = s.stock_id ORDER BY si.trade_date DESC LIMIT 1
    ) i ON TRUE
    LEFT JOIN daily_prices dp ON dp.stock_id = s.stock_id AND dp.trade_date = i.trade_date
    WHERE UPPER(s.symbol) = UPPER($1)
    LIMIT 1
    `,
    [symbol.trim()],
  );
  const h = head[0];
  if (!h) return null;

  const barRows = await query<{ d: string; c: number; v: number; rs: number | null }>(
    `
    SELECT dp.trade_date::text AS d,
           (dp.close * COALESCE(dp.adj_factor, 1))::float8 AS c,
           dp.volume::float8 AS v,
           i.rs_rank::float8 AS rs
    FROM daily_prices dp
    LEFT JOIN stock_indicators_daily i
      ON i.stock_id = dp.stock_id AND i.trade_date = dp.trade_date
    WHERE dp.stock_id = $1
    ORDER BY dp.trade_date DESC
    LIMIT 760
    `,
    [Number(h.stock_id)],
  );
  barRows.reverse();

  const bars: PortalBar[] = barRows.map((b) => [
    String(b.d),
    Math.round(Number(b.c) * 100) / 100,
    Number(b.v),
    r2(b.rs),
  ]);

  return {
    symbol: String(h.symbol),
    company_name: String(h.company_name ?? ""),
    sector_name: (h.sector_name as string | null) ?? null,
    trade_date: (h.trade_date as string | null) ?? null,
    close: r2(h.close),
    ret_1d: r2(h.ret_1d),
    ret_1w: r2(h.ret_1w),
    ret_1m: r2(h.ret_1m),
    ret_3m: r2(h.ret_3m),
    rs_rank: r2(h.rs_rank),
    rsi_14: r2(h.rsi_14),
    pct_from_52wh: r2(h.pct_from_52wh),
    at20_cr: r2(h.at20_cr),
    stage: (h.stage as string | null) ?? null,
    bars,
  };
}

export const getPortalChart = cachedRead(
  "getPortalChart",
  EOD_CACHE_SECONDS,
  getPortalChartImpl,
);
