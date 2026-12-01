import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { listAlerts } from "@/lib/jarvis/monitor";

/**
 * POST /api/monitor/alerts  { id: string }
 * Acknowledge a system alert so it stops appearing in "missed items".
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

    const updated = await db.systemAlert.update({
      where: { id },
      data: { acknowledgedAt: new Date(), acknowledgedBy: "user" },
    });
    return NextResponse.json({ acknowledged: true, alert: updated });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "acknowledge failed" },
      { status: 500 }
    );
  }
}

/** GET /api/monitor/alerts — recent alerts (optionally only unacknowledged). */
export async function GET(req: NextRequest) {
  const onlyOpen = req.nextUrl.searchParams.get("open") === "1";
  try {
    const alerts = onlyOpen
      ? await db.systemAlert.findMany({ where: { acknowledgedAt: null }, orderBy: { createdAt: "desc" }, take: 25 })
      : await listAlerts(25);
    return NextResponse.json({ alerts });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "list failed" },
      { status: 500 }
    );
  }
}
