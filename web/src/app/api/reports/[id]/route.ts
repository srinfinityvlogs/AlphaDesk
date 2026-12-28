import { NextResponse } from "next/server";
import { getReportById } from "@/lib/reports-server";

export const dynamic = "force-dynamic";

/** GET /api/reports/:id → one full edition with its revisions and adjacent editions. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const numeric = Number(id);
  if (!Number.isInteger(numeric) || numeric <= 0) {
    return NextResponse.json({ error: "Report id must be a positive integer" }, { status: 400 });
  }
  try {
    const payload = await getReportById(numeric);
    if (!payload) return NextResponse.json({ error: "Report not found" }, { status: 404 });
    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Report query failed" },
      { status: 500 },
    );
  }
}
