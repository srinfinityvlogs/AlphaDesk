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
      SELECT s.symbol, s.company_name, s.series, s.amfi_category,
             sec.name AS sector_name,
             p.close AS latest_close,
             p.trade_date::text AS latest_date
      FROM stocks s
      LEFT JOIN sectors sec ON sec.sector_id = s.sector_id
      LEFT JOIN LATERAL (
        SELECT close, trade_date FROM daily_prices dp
        WHERE dp.stock_id = s.stock_id
        ORDER BY dp.trade_date DESC LIMIT 1
      ) p ON true
      WHERE UPPER(s.symbol) LIKE $1 OR UPPER(s.company_name) LIKE $1
      ORDER BY
        CASE WHEN UPPER(s.symbol) = $2 THEN 0
             WHEN UPPER(s.symbol) LIKE $3 THEN 1
             ELSE 2 END,
        s.is_active DESC,
        s.is_etf_or_reit ASC,
        s.symbol ASC
      LIMIT 12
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
