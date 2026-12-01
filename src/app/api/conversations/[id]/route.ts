import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

type Params = { params: Promise<{ id: string }> };

/** GET /api/conversations/[id] — messages of a session */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const conversation = await db.conversation.findUnique({ where: { id } });
    if (!conversation) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }
    const messages = await db.message.findMany({
      where: { conversationId: id },
      orderBy: { createdAt: "asc" },
    });
    return NextResponse.json({
      conversation,
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        toolCalls: m.toolCalls ? JSON.parse(m.toolCalls) : null,
        createdAt: m.createdAt,
      })),
    });
  } catch (error) {
    console.error("[/api/conversations/[id] GET]", error);
    return NextResponse.json({ error: "Failed to load conversation" }, { status: 500 });
  }
}

/** DELETE /api/conversations/[id] — remove a session and its messages */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    await db.conversation.delete({ where: { id } });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    console.error("[/api/conversations/[id] DELETE]", error);
    return NextResponse.json({ error: "Failed to delete conversation" }, { status: 500 });
  }
}
