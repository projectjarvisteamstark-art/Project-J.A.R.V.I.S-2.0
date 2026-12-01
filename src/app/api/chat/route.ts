import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { orchestrateStream } from "@/lib/jarvis/orchestrator";
import type { ToolInvocation } from "@/lib/jarvis/types";
import { reportSignal } from "@/lib/jarvis/health-signal";

/**
 * POST /api/chat  (Server-Sent Events stream)
 * Body: { conversationId?: string, message: string }
 *
 * Event frames (one JSON object per `data:` line):
 *   meta   — { conversationId, userMessage }
 *   status — { message }                      (e.g. "Searching the web")
 *   tool   — { tool: ToolInvocation }        (tool executed, result included)
 *   delta  — { text }                        (live reply text as it is generated)
 *   done   — { conversationId, reply }       (persisted final state)
 *   error  — { error }
 */
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  let message = "";
  let requestConversationId: string | undefined;

  try {
    const body = await req.json();
    message = typeof body?.message === "string" ? body.message.trim() : "";
    requestConversationId = typeof body?.conversationId === "string" ? body.conversationId : undefined;
  } catch {
    return new Response(JSON.stringify({ error: "invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!message) {
    return new Response(JSON.stringify({ error: "message is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (message.length > 4000) {
    return new Response(JSON.stringify({ error: "message too long (max 4000 chars)" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Resolve or create the conversation + persist the user message before
  // the stream starts so a client disconnect does not lose the record.
  let conversation = requestConversationId
    ? await db.conversation.findUnique({ where: { id: requestConversationId } })
    : null;
  if (!conversation) {
    conversation = await db.conversation.create({
      data: { title: message.slice(0, 60) || "New session" },
    });
  }
  const conversationId = conversation.id;

  const userMessage = await db.message.create({
    data: { conversationId, role: "user", content: message },
  });

  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };

      // Heartbeat: keeps the SSE connection visibly alive while tools run
      // and retries back off, so proxies and the client know it is working.
      const heartbeat = setInterval(() => send({ type: "ping" }), 10_000);

      send({
        type: "meta",
        conversationId,
        userMessage: {
          id: userMessage.id,
          role: "user",
          content: message,
          createdAt: userMessage.createdAt,
        },
      });

      try {
        const result = await orchestrateStream(conversationId, message, {
          onStatus: (m) => send({ type: "status", message: m }),
          onTool: (invocation: ToolInvocation) => send({ type: "tool", tool: invocation }),
          onDelta: (text) => send({ type: "delta", text }),
        });

        const assistantMessage = await db.message.create({
          data: {
            conversationId,
            role: "assistant",
            content: result.reply,
            toolCalls: result.toolCalls.length > 0 ? JSON.stringify(result.toolCalls) : null,
          },
        });

        await db.conversation.update({
          where: { id: conversationId },
          data: { title: conversation.title === "New session" ? message.slice(0, 60) : conversation.title },
        });

        send({
          type: "done",
          conversationId,
          reply: {
            id: assistantMessage.id,
            role: "assistant",
            content: result.reply,
            toolCalls: result.toolCalls,
            createdAt: assistantMessage.createdAt,
          },
        });
        // Passive health signal: the platform is alive (chat just worked).
        reportSignal("ai", true, "chat");
      } catch (error) {
        const detail = error instanceof Error ? error.message : "Chat orchestration failed";
        console.error("[/api/chat]", error);
        // Passive health signal: a real chat call failed (captures 429).
        reportSignal("ai", false, "chat", error);
        send({ type: "error", error: detail });
      } finally {
        clearInterval(heartbeat);
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed by client disconnect
        }
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
