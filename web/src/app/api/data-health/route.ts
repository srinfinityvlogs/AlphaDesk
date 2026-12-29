import { NextRequest, NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import {
  getDataHealthAnomalies,
  getDataHealthExceptions,
  getDataHealthRuns,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

/**
 * Lazy detail tables for /data-health. The page server-renders KPIs, the
 * dataset matrix and coverage panels; the heavy row tables (anomalies,
 * exceptions, recent runs) load on first expand so their markup is not
 * duplicated in the initial HTML + RSC flight payload. Rows ship as compact
 * tuples — see DataHealthTables.tsx for the field order.
 */
export async function GET(req: NextRequest) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ db, error: "Database unreachable" }, { status: 503 });
  }
  const part = req.nextUrl.searchParams.get("part");
  try {
    if (part === "anomalies") {
      const { activeRows, inactiveRows, counts } = await getDataHealthAnomalies();
      const tuple = (a: (typeof activeRows)[number]) =>
        [
          a.action_id,
          a.ex_date,
          a.symbol,
          a.company_name,
          a.action_type,
          a.observed_jump_pct === null ? null : Number(a.observed_jump_pct.toFixed(2)),
          a.notes,
        ] as const;
      return NextResponse.json({
        db,
        counts,
        active: activeRows.map(tuple),
        inactive: inactiveRows.map(tuple),
      });
    }
    if (part === "exceptions") {
      const rows = await getDataHealthExceptions();
      return NextResponse.json({
        db,
        rows: rows.map(
          (r) =>
            [
              r.run_id,
              r.started_at,
              r.job_name,
              r.target_date,
              r.status,
              r.rows_upserted,
              r.error_message,
            ] as const,
        ),
      });
    }
    if (part === "runs") {
      const rows = await getDataHealthRuns();
      return NextResponse.json({
        db,
        rows: rows.map(
          (r) =>
            [
              r.run_id,
              r.started_at,
              r.job_name,
              r.target_date,
              r.source_name,
              r.status,
              r.rows_in,
              r.rows_upserted,
              r.rows_rejected,
              r.duration_ms,
              r.error_message,
            ] as const,
        ),
      });
    }
    return NextResponse.json(
      { error: "Unknown part. Use ?part=anomalies|exceptions|runs" },
      { status: 400 },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Data health query failed" },
      { status: 500 },
    );
  }
}
