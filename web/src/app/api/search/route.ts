import { NextRequest, NextResponse } from "next/server";
import { isDatabaseConfigured, query } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (!q || q.length < 1 || !isDatabaseConfigured()) {
    return NextResponse.json({ results: [] });
  }
  try {
    const pattern = `%${q.toUpperCase()}%`;
    const rows = await query<{
      symbol: string;
      company_name: string;
      series: string;
      amfi_category: string | null;
      sector_name: string | null;
      latest_close: number | null;
      latest_date: string | null;
    }>(
      `
      WITH matches AS (
        -- Pick the 12 matches first; the latest-price lookup below then runs
        -- 12 times instead of once per matching stock.
        SELECT s.stock_id, s.symbol, s.company_name, s.series, s.amfi_category, s.sector_id,
               CASE WHEN UPPER(s.symbol) = $2 THEN 0
                    WHEN UPPER(s.symbol) LIKE $3 THEN 1
                    ELSE 2 END AS rank_bucket,
               s.is_active, s.is_etf_or_reit
        FROM stocks s
        WHERE UPPER(s.symbol) LIKE $1 OR UPPER(s.company_name) LIKE $1
        ORDER BY rank_bucket, s.is_active DESC, s.is_etf_or_reit ASC, s.symbol ASC
        LIMIT 12
      )
      SELECT m.symbol, m.company_name, m.series, m.amfi_category,
             sec.name AS sector_name,
             p.close AS latest_close,
             p.trade_date::text AS latest_date
      FROM matches m
      LEFT JOIN sectors sec ON sec.sector_id = m.sector_id
      LEFT JOIN LATERAL (
        SELECT close, trade_date FROM daily_prices dp
        WHERE dp.stock_id = m.stock_id
        ORDER BY dp.trade_date DESC LIMIT 1
      ) p ON true
      ORDER BY m.rank_bucket, m.is_active DESC, m.is_etf_or_reit ASC, m.symbol ASC
      `,
      [pattern, q.toUpperCase(), `${q.toUpperCase()}%`],
    );
    return NextResponse.json({ results: rows });
  } catch (err) {
    return NextResponse.json(
      { results: [], error: err instanceof Error ? err.message : "Search failed" },
      { status: 500 },
    );
  }
}
