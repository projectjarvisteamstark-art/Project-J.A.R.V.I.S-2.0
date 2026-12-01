import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

type Params = { params: Promise<{ id: string }> };

/** PATCH /api/notes/[id] — edit a note */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const body = await req.json();
    const data: { title?: string; content?: string } = {};
    if (typeof body?.title === "string" && body.title.trim()) data.title = body.title.trim();
    if (typeof body?.content === "string") data.content = body.content;
    const note = await db.note.update({ where: { id }, data });
    return NextResponse.json({ note });
  } catch (error) {
    console.error("[/api/notes/[id] PATCH]", error);
    return NextResponse.json({ error: "Failed to update note" }, { status: 500 });
  }
}

/** DELETE /api/notes/[id] */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    await db.note.delete({ where: { id } });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    console.error("[/api/notes/[id] DELETE]", error);
    return NextResponse.json({ error: "Failed to delete note" }, { status: 500 });
  }
}
