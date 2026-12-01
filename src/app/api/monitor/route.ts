import { NextRequest, NextResponse } from "next/server";
import { getMonitorSnapshot } from "@/lib/jarvis/monitor";

/**
 * GET /api/monitor?minutes=60
 * Full continuous-monitoring snapshot: latest metrics, history for charts,
 * active anomalies, persisted alerts, and "missed items" (overdue tasks,
 * unacknowledged alerts, failed tool runs). Polling this route also syncs
 * monitor anomalies into the persistent SystemAlert table.
 */
export async function GET(req: NextRequest) {
  const minutesRaw = Number(req.nextUrl.searchParams.get("minutes") ?? "60");
  const minutes = Number.isFinite(minutesRaw) ? Math.min(360, Math.max(5, minutesRaw)) : 60;

  try {
    const snapshot = await getMonitorSnapshot(minutes);
    return NextResponse.json(snapshot);
  } catch (error) {
    return NextResponse.json(
      {
        monitorOnline: false,
        latest: null,
        processes: [],
        activeAlerts: [],
        history: [],
        summary: null,
        startedAt: null,
        sampleErrors: 0,
        alerts: [],
        missed: [],
        error: error instanceof Error ? error.message : "monitor snapshot failed",
      },
      { status: 200 }
    );
  }
}
