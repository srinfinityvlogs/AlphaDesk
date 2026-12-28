import { NextResponse } from "next/server";
import { getDataHealthPayload } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const payload = await getDataHealthPayload();
    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Health query failed" },
      { status: 500 },
    );
  }
}
