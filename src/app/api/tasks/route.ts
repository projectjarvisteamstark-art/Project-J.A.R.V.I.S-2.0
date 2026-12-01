import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

/** GET /api/tasks — all tasks */
export async function GET() {
  try {
    const tasks = await db.task.findMany({
      orderBy: [{ completed: "asc" }, { dueAt: "asc" }, { createdAt: "desc" }],
    });
    return NextResponse.json({ tasks });
  } catch (error) {
    console.error("[/api/tasks GET]", error);
    return NextResponse.json({ error: "Failed to list tasks" }, { status: 500 });
  }
}

/** POST /api/tasks — create a task from the UI */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    if (!title) {
      return NextResponse.json({ error: "title is required" }, { status: 400 });
    }
    const detail = typeof body?.detail === "string" && body.detail.trim() ? body.detail.trim() : null;
    let dueAt: Date | null = null;
    if (typeof body?.dueAt === "string" && body.dueAt.trim()) {
      const d = new Date(body.dueAt);
      if (!Number.isNaN(d.getTime())) dueAt = d;
    }
    const task = await db.task.create({ data: { title, detail, dueAt } });
    return NextResponse.json({ task });
  } catch (error) {
    console.error("[/api/tasks POST]", error);
    return NextResponse.json({ error: "Failed to create task" }, { status: 500 });
  }
}
