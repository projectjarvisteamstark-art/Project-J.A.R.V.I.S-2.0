import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

type Params = { params: Promise<{ id: string }> };

/** DELETE /api/memory/[id] — user-controlled deletion of a memory */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    await db.memory.delete({ where: { id } });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    console.error("[/api/memory/[id] DELETE]", error);
    return NextResponse.json({ error: "Failed to delete memory" }, { status: 500 });
  }
}
