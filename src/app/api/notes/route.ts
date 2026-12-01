import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

/** GET /api/notes — all notes */
export async function GET() {
  try {
    const notes = await db.note.findMany({ orderBy: { updatedAt: "desc" } });
    return NextResponse.json({ notes });
  } catch (error) {
    console.error("[/api/notes GET]", error);
    return NextResponse.json({ error: "Failed to list notes" }, { status: 500 });
  }
}

/** POST /api/notes — create a note */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const content = typeof body?.content === "string" ? body.content.trim() : "";
    if (!title) {
      return NextResponse.json({ error: "title is required" }, { status: 400 });
    }
    const note = await db.note.create({ data: { title, content } });
    return NextResponse.json({ note });
  } catch (error) {
    console.error("[/api/notes POST]", error);
    return NextResponse.json({ error: "Failed to create note" }, { status: 500 });
  }
}
