import { NextResponse } from "next/server";
import { getReportById } from "@/lib/reports-server";
import { renderReportPdf, reportPdfFilename } from "@/lib/report-pdf";

export const dynamic = "force-dynamic";

/**
 * GET /api/reports/:id/pdf → PDF generated on demand from the stored
 * sections_json snapshot (text/tables v1, no chart images).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const numeric = Number(id);
  if (!Number.isInteger(numeric) || numeric <= 0) {
    return NextResponse.json({ error: "Report id must be a positive integer" }, { status: 400 });
  }
  try {
    const payload = await getReportById(numeric);
    if (!payload) return NextResponse.json({ error: "Report not found" }, { status: 404 });
    const pdf = renderReportPdf(payload.report);
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${reportPdfFilename(payload.report)}"`,
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "PDF generation failed" },
      { status: 500 },
    );
  }
}
