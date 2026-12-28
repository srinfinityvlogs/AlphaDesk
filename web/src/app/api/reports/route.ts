import { NextResponse, type NextRequest } from "next/server";
import {
  getReportArchive,
  getReportById,
  isReportType,
  listLatestReports,
  type ReportType,
} from "@/lib/reports-server";

export const dynamic = "force-dynamic";

/**
 * GET /api/reports                     → latest editions + counts + freshness
 * GET /api/reports?type=FINAL          → filter by MORNING | PRELIM | FINAL
 * GET /api/reports?limit=5             → latest N editions
 * GET /api/reports?id=4                → one full edition (with revisions and neighbours)
 */
export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;

    const idParam = sp.get("id");
    if (idParam) {
      const payload = await getReportById(idParam);
      if (!payload) return NextResponse.json({ error: "Report not found" }, { status: 404 });
      return NextResponse.json(payload);
    }

    const typeRaw = (sp.get("type") ?? "").trim().toUpperCase();
    if (typeRaw && typeRaw !== "ALL" && !isReportType(typeRaw)) {
      return NextResponse.json({ error: "type must be MORNING, PRELIM or FINAL" }, { status: 400 });
    }
    const type: ReportType | null = isReportType(typeRaw) ? typeRaw : null;

    const limitRaw = Number(sp.get("limit") ?? "");
    if (Number.isFinite(limitRaw) && limitRaw > 0) {
      const limit = Math.min(200, Math.trunc(limitRaw));
      const rows = await listLatestReports(limit);
      const reports = type ? rows.filter((r) => r.report_type === type) : rows;
      return NextResponse.json({ count: reports.length, reports });
    }

    const archive = await getReportArchive(type);
    return NextResponse.json({
      count: archive.reports.length,
      counts: archive.counts,
      freshness: archive.freshness,
      reports: archive.reports,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Reports query failed" },
      { status: 500 },
    );
  }
}
