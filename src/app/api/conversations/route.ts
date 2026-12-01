import { NextResponse } from "next/server";
import { db } from "@/lib/db";

/** GET /api/conversations — list all sessions */
export async function GET() {
  try {
    const conversations = await db.conversation.findMany({
      orderBy: { updatedAt: "desc" },
      include: { messages: { select: { id: true } } },
    });
    return NextResponse.json({
      conversations: conversations.map((c) => ({
        id: c.id,
        title: c.title,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        messageCount: c.messages.length,
      })),
    });
  } catch (error) {
    console.error("[/api/conversations GET]", error);
    return NextResponse.json({ error: "Failed to list conversations" }, { status: 500 });
  }
}
