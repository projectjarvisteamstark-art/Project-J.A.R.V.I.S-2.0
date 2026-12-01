import { db } from "@/lib/db";
import { TOOLS, executeTool } from "./tools";
import { buildSystemPrompt, toolResultMessage } from "./system-prompt";
import type { ChatMessage, OrchestratorResult, ToolInvocation } from "./types";
import { DEFAULT_SETTINGS } from "./types";
import { isDeepgramConfigured } from "./deepgram";
import { DEFAULT_FISH_VOICE, isFishAudioConfigured } from "./fish-audio";
import { AUTH_DELAYS_CHAT, isTransientAuthError, withZaiAuthRetry } from "./zai-auth";
import { isRateLimitError } from "./health-signal";

/** The JARVIS reference voice on Fish Audio — the primary voice engine. */
export const DEFAULT_DEEPGRAM_VOICE = "dg:aura-2-draco-en";
export const DEFAULT_FISH_VOICE_ID = DEFAULT_FISH_VOICE.id;

// ---- speed tuning -------------------------------------------------------
const MAX_ITERATIONS = 4;
/** Shorter history = fewer prompt tokens = faster turns. */
const MAX_CONTEXT_MESSAGES = 12;
const MAX_MEMORIES = 8;
/** Hard generation cap keeps replies snappy (JARVIS is concise by voice). */
const MAX_TOKENS = 1024;

interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Get a setting value with default fallback. */
export async function getSettings(): Promise<Record<string, string>> {
  const rows = await db.setting.findMany();
  const result = { ...DEFAULT_SETTINGS };
  for (const row of rows) result[row.key] = row.value;
  // Fish Audio's cloned JARVIS reference voice is the engine of record:
  // when the key is configured and the user has never explicitly picked a
  // different provider's voice, default to it.
  if (!rows.some((r) => r.key === "voice") && isFishAudioConfigured()) {
    result.voice = DEFAULT_FISH_VOICE_ID;
  } else if (!rows.some((r) => r.key === "voice") && isDeepgramConfigured()) {
    // Legacy default: the deep British male JARVIS voice (Draco).
    result.voice = DEFAULT_DEEPGRAM_VOICE;
  }
  return result;
}

/** Persist a settings object (upsert each key). */
export async function saveSettings(values: Record<string, string>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    if (!(key in DEFAULT_SETTINGS)) continue; // allowlisted keys only
    await db.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
  }
}

/**
 * Parse a potential tool-call JSON from a model reply.
 * The model is instructed to emit a bare JSON object when it wants a tool.
 * We tolerate code fences and surrounding prose to be robust.
 */
export function parseToolCall(reply: string): { tool: string; arguments: Record<string, unknown> } | null {
  const text = reply.trim();

  // Direct JSON object
  const direct = tryParseJsonObject(text);
  if (direct && isToolCall(direct)) return normalize(direct);

  // JSON inside code fences
  const fenceMatch = text.match(/```(?:json|tool)?\s*([\s\S]*?)```/);
  if (fenceMatch) {
    const parsed = tryParseJsonObject(fenceMatch[1].trim());
    if (parsed && isToolCall(parsed)) return normalize(parsed);
  }

  // First {...} block in the reply
  const braceMatch = text.match(/\{[\s\S]*\}/);
  if (braceMatch) {
    const parsed = tryParseJsonObject(braceMatch[0]);
    if (parsed && isToolCall(parsed)) return normalize(parsed);
  }

  return null;
}

function tryParseJsonObject(text: string): Record<string, unknown> | null {
  if (!text.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isToolCall(obj: Record<string, unknown>): boolean {
  return (
    typeof obj.tool === "string" &&
    (obj.arguments === undefined || typeof obj.arguments === "object")
  );
}

/**
 * Normalize a parsed tool call. Tolerates models that put parameters at the
 * top level instead of inside "arguments" by merging unknown top-level keys
 * into the arguments object (top-level keys win over nested ones).
 */
function normalize(obj: Record<string, unknown>): { tool: string; arguments: Record<string, unknown> } {
  const nested =
    obj.arguments && typeof obj.arguments === "object" && !Array.isArray(obj.arguments)
      ? (obj.arguments as Record<string, unknown>)
      : {};
  const flattened = { ...nested };
  for (const [key, value] of Object.entries(obj)) {
    if (key === "tool" || key === "arguments") continue;
    if (key in nested) continue; // nested form takes precedence when both present
    flattened[key] = value;
  }
  return { tool: obj.tool as string, arguments: flattened };
}

/**
 * Parse the upstream SSE stream of a chat completion into text.
 * The SDK returns the raw Response.body when `stream: true`.
 */
async function consumeStream(
  body: ReadableStream<Uint8Array>,
  onDelta?: (chunk: string) => void
): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";

  // "mode" decides whether chunks are forwarded live. A reply that begins
  // with "{\" or a code fence may be a tool-call JSON, which must never be
  // streamed to the user as prose — so we buffer those entirely.
  let decided = false;
  let proseMode = false;

  const handleEvent = (payload: string) => {
    if (payload === "[DONE]") return;
    let delta: string | undefined;
    try {
      const obj = JSON.parse(payload);
      delta = obj?.choices?.[0]?.delta?.content ?? obj?.choices?.[0]?.message?.content;
    } catch {
      return;
    }
    if (typeof delta !== "string" || delta.length === 0) return;
    full += delta;
    if (!decided) {
      const visible = full.trimStart();
      if (visible.length > 0) {
        decided = true;
        proseMode = !visible.startsWith("{") && !visible.startsWith("```");
      }
    }
    if (proseMode && onDelta) onDelta(delta);
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (line.startsWith("data:")) handleEvent(line.slice(5).trim());
    }
  }
  const tail = buffer.trim();
  if (tail.startsWith("data:")) handleEvent(tail.slice(5).trim());
  return full;
}

/**
 * One streamed chat completion, with retry/backoff for rate limits (429)
 * and transient upstream errors. Retries are safe only while nothing has
 * been streamed to the user yet — otherwise the failure propagates.
 */
async function completeStreaming(
  messages: LLMMessage[],
  onDelta?: (chunk: string) => void
): Promise<string> {
  let emitted = false;
  const forward: ((chunk: string) => void) | undefined = onDelta
    ? (chunk) => {
        emitted = true;
        onDelta(chunk);
      }
    : undefined;

  let lastError: unknown;
  const attempts = 4;
  for (let attempt = 0; attempt <= attempts; attempt++) {
    try {
      // Fresh client per attempt via withZaiAuthRetry: rides out the
      // platform's auth-token rotation window (401 "missing X-Token
      // header") instead of retrying a dead token. The chat SSE stream
      // heartbeats every 10s, so a long wait stays invisible to the user.
      const completion = await withZaiAuthRetry(
        (zai) =>
          zai.chat.completions.create({
            messages,
            stream: true,
            thinking: { type: "disabled" },
            max_tokens: MAX_TOKENS,
          }),
        AUTH_DELAYS_CHAT
      );
      if (completion && typeof (completion as ReadableStream<Uint8Array>).getReader === "function") {
        return await consumeStream(completion as unknown as ReadableStream<Uint8Array>, forward);
      }
      // Non-streamed JSON response
      const text = completion?.choices?.[0]?.message?.content ?? "";
      if (text && forward) forward(text);
      return text;
    } catch (error) {
      if (emitted) throw error; // mid-prose failure: retrying would duplicate output
      // Auth failures were already retried through the full ladder —
      // rethrow instead of burning this loop's attempts on a dead token.
      if (isTransientAuthError(error)) throw error;
      lastError = error;
      if (attempt < attempts) {
        // Backoff ladder. A 429 (usage quota exhausted) says "try again
        // later" and the window lasts minutes — waiting longer between
        // attempts both avoids re-triggering the limit and gives the
        // quota a chance to recover mid-turn. Other upstream errors use
        // the faster generic ladder. The SSE stream heartbeats every 10s,
        // so the client keeps seeing progress rather than timing out.
        const rateLimited = isRateLimitError(error);
        const backoff = rateLimited
          ? [8000, 20000, 40000][attempt] ?? 40000
          : [2000, 6000, 15000, 30000][attempt] ?? 30000;
        await new Promise((r) => setTimeout(r, backoff));
      }
    }
  }
  throw lastError;
}

export interface StreamCallbacks {
  /** Live text delta of the final natural-language answer. */
  onDelta?: (chunk: string) => void;
  /** A tool was executed (with its result). */
  onTool?: (invocation: ToolInvocation) => void;
  /** Progress narration (e.g. "Searching the web"). */
  onStatus?: (message: string) => void;
}

/**
 * The JARVIS brain — streaming variant. Emits text deltas the moment the
 * model produces them, so the user sees the answer while it is generated.
 */
export async function orchestrateStream(
  conversationId: string,
  userMessage: string,
  callbacks: StreamCallbacks = {}
): Promise<OrchestratorResult> {
  // Parallel data loading — settings, history and memories at once.
  const [settings, history, memories] = await Promise.all([
    getSettings(),
    db.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: "asc" },
      take: MAX_CONTEXT_MESSAGES,
    }),
    db.memory.findMany({
      orderBy: [{ importance: "desc" }, { updatedAt: "desc" }],
      take: MAX_MEMORIES,
    }),
  ]);

  const tz = settings.timezone ?? "Asia/Dubai";
  const nowIso = new Intl.DateTimeFormat("en-GB", { timeZone: tz, dateStyle: "full", timeStyle: "long" }).format(new Date());

  const systemPrompt = buildSystemPrompt(
    TOOLS,
    tz,
    settings.addressAs ?? "Sir",
    settings.systemPromptExtra ?? "",
    nowIso
  );

  const memoryBlock =
    memories.length > 0
      ? `Known long-term memories about the user (recency/importance ordered):\n${memories
          .map((m) => `- [${m.category}] ${m.content}`)
          .join("\n")}`
      : "No long-term memories stored yet.";

  const webSearchNote =
    "The web-search integration (web_search + read_page tools) is configured and live on this server. Use web_search for any current-events, price, news or otherwise live question.";

  const llmMessages: LLMMessage[] = [
    {
      role: "system",
      content: `${systemPrompt}\n\n${memoryBlock}\n${webSearchNote}`,
    },
    ...history
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
    { role: "user", content: userMessage },
  ];

  const toolCalls: ToolInvocation[] = [];
  let iterations = 0;
  let finalReply = "";
  let lastCallKey = "";

  while (iterations < MAX_ITERATIONS) {
    iterations++;
    const reply = await completeStreaming(llmMessages, callbacks.onDelta);

    const call = parseToolCall(reply);
    if (!call) {
      finalReply = reply.trim() || "I am afraid I could not produce a response, Sir. Please try again.";
      break;
    }

    const callKey = `${call.tool}|${JSON.stringify(call.arguments)}`;
    if (callKey === lastCallKey) {
      // Model is repeating the exact tool call it just made — nudge it to
      // answer instead of burning iterations and hitting rate limits.
      llmMessages.push({ role: "assistant", content: JSON.stringify({ tool: call.tool, arguments: call.arguments }) });
      llmMessages.push({
        role: "user",
        content:
          "[SYSTEM] You just called this exact tool with these exact arguments and already have its result above. Do NOT repeat it. Produce your final natural-language answer to the user now.",
      });
      continue;
    }
    lastCallKey = callKey;

    callbacks.onStatus?.(describeTool(call.tool));
    const invocation = await executeTool(call.tool, call.arguments);
    toolCalls.push(invocation);
    callbacks.onTool?.(invocation);

    // Feed the tool result back to the model for the next reasoning step
    llmMessages.push({ role: "assistant", content: JSON.stringify({ tool: call.tool, arguments: call.arguments }) });
    llmMessages.push({ role: "user", content: toolResultMessage(call.tool, invocation.result) });

    if (iterations === MAX_ITERATIONS) {
      // Safety valve: force a final answer
      llmMessages.push({
        role: "user",
        content: "[SYSTEM] Tool budget exhausted. Produce your final answer to the user now in natural language.",
      });
      const final = await completeStreaming(llmMessages, callbacks.onDelta);
      finalReply =
        final.trim() ||
        "I hit my tool-use limit for this request, Sir. Let me know how you would like to proceed.";
    } else {
      finalReply =
        "I stopped after my tool budget for this request, Sir. Let me know how you would like to proceed.";
    }
  }

  return { reply: finalReply, toolCalls, iterations };
}

/** Human-readable narration for the HUD while a tool runs. */
function describeTool(tool: string): string {
  switch (tool) {
    case "web_search":
      return "Searching the web";
    case "read_page":
      return "Reading page";
    case "desktop_status":
      return "Reading system telemetry";
    case "desktop_list_files":
    case "desktop_read_file":
      return "Accessing desktop agent";
    case "desktop_command":
      return "Running diagnostic";
    case "create_task":
      return "Creating task";
    case "list_tasks":
      return "Listing tasks";
    case "create_note":
      return "Creating note";
    case "remember":
      return "Storing memory";
    case "recall_memories":
      return "Recalling memories";
    default:
      return `Executing ${tool}`;
  }
}

/**
 * Non-streaming wrapper (kept for internal/compat use).
 */
export async function orchestrate(
  conversationId: string,
  userMessage: string
): Promise<OrchestratorResult> {
  return orchestrateStream(conversationId, userMessage);
}

export type { ChatMessage };
