import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

type Params = { params: Promise<{ id: string }> };

/** PATCH /api/tasks/[id] — toggle completion or edit */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const body = await req.json();
    const data: { completed?: boolean; completedAt?: Date | null; title?: string; detail?: string; dueAt?: Date | null } = {};

    if (typeof body?.completed === "boolean") {
      data.completed = body.completed;
      data.completedAt = body.completed ? new Date() : null;
    }
    if (typeof body?.title === "string" && body.title.trim()) data.title = body.title.trim();
    if (typeof body?.detail === "string") data.detail = body.detail.trim() || null;
    if (typeof body?.dueAt === "string") {
      const d = new Date(body.dueAt);
      data.dueAt = Number.isNaN(d.getTime()) ? null : d;
    }

    const task = await db.task.update({ where: { id }, data });
    return NextResponse.json({ task });
  } catch (error) {
    console.error("[/api/tasks/[id] PATCH]", error);
    return NextResponse.json({ error: "Failed to update task" }, { status: 500 });
  }
}

/** DELETE /api/tasks/[id] */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    await db.task.delete({ where: { id } });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    console.error("[/api/tasks/[id] DELETE]", error);
    return NextResponse.json({ error: "Failed to delete task" }, { status: 500 });
  }
}
