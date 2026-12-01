import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

/** GET /api/memory — list long-term memories */
export async function GET() {
  try {
    const memories = await db.memory.findMany({
      orderBy: [{ importance: "desc" }, { updatedAt: "desc" }],
    });
    return NextResponse.json({ memories });
  } catch (error) {
    console.error("[/api/memory GET]", error);
    return NextResponse.json({ error: "Failed to list memories" }, { status: 500 });
  }
}

/** POST /api/memory — create a memory explicitly from the UI */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const content = typeof body?.content === "string" ? body.content.trim() : "";
    if (!content) {
      return NextResponse.json({ error: "content is required" }, { status: 400 });
    }
    const category =
      typeof body?.category === "string" && ["general", "preference", "project", "person", "task-context"].includes(body.category)
        ? body.category
        : "general";
    const importance =
      typeof body?.importance === "number" ? Math.min(5, Math.max(1, Math.round(body.importance))) : 3;

    const memory = await db.memory.create({
      data: { content, category, importance, source: "user" },
    });
    return NextResponse.json({ memory });
  } catch (error) {
    console.error("[/api/memory POST]", error);
    return NextResponse.json({ error: "Failed to create memory" }, { status: 500 });
  }
}
