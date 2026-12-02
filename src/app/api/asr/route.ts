import { NextRequest, NextResponse } from "next/server";
import { deepgramListen, isDeepgramConfigured } from "@/lib/jarvis/deepgram";
import { AUTH_DELAYS_VOICE, isTransientAuthError, withZaiAuthRetry } from "@/lib/jarvis/zai-auth";
import { isRateLimitError, reportSignal } from "@/lib/jarvis/health-signal";

const MAX_AUDIO_BYTES = 20 * 1024 * 1024; // 20MB
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GROQ_STT_MODEL = process.env.GROQ_STT_MODEL || "whisper-large-v3-turbo";

/** Groq Whisper transcription using the server-side key. */
async function groqListen(audioBuffer: Buffer): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audioBuffer)], { type: "audio/wav" }), "recording.wav");
  form.append("model", GROQ_STT_MODEL);
  form.append("language", "en");
  form.append("response_format", "json");

  const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${GROQ_API_KEY}` },
    body: form,
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Groq STT failed (${response.status}): ${detail.slice(0, 240)}`);
  }
  const result = (await response.json()) as { text?: string };
  return (result.text ?? "").trim();
}

/**
 * POST /api/asr
 * Body: { audio_base64: string }  (WAV audio from the browser recorder)
 *
 * Provider routing:
 *   1. Deepgram Nova-3 (server-side key, never exposed to the browser)
 *   2. Z.ai ASR as fallback if Deepgram fails
 *
 * Returns: { text, provider, fallback? }
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const audio_base64 = typeof body?.audio_base64 === "string" ? body.audio_base64 : "";

    if (!audio_base64) {
      return NextResponse.json({ error: "audio_base64 is required" }, { status: 400 });
    }
    if (audio_base64.length > MAX_AUDIO_BYTES * 1.4) {
      return NextResponse.json({ error: "audio payload too large" }, { status: 413 });
    }

    const wavBuffer = Buffer.from(audio_base64, "base64");

    // -------- Groq Whisper path (configured on the live Netlify site) --------
    if (GROQ_API_KEY?.trim()) {
      try {
        const text = await groqListen(wavBuffer);
        if (text) {
          reportSignal("ai", true, "asr");
          return NextResponse.json({ text, provider: "groq" });
        }
        console.warn("[/api/asr] Groq returned an empty transcript; trying the next provider");
      } catch (error) {
        console.error("[/api/asr] Groq failed, trying the next ASR provider:", error);
      }
    }

    // -------- Deepgram Nova-3 path --------
    if (isDeepgramConfigured()) {
      try {
        const text = await deepgramListen(wavBuffer);
        if (!text) {
          return NextResponse.json(
            { error: "No speech detected in audio", text: "", provider: "deepgram" },
            { status: 422 }
          );
        }
        reportSignal("ai", true, "asr");
        return NextResponse.json({ text, provider: "deepgram" });
      } catch (error) {
        console.error("[/api/asr] Deepgram failed, falling back to Z.ai ASR:", error);
        // fall through
      }
    }

    // -------- Z.ai path --------
    // The SDK auth token is periodically rotated by the platform; a
    // request racing the rotation fails with a transient 401 ("missing
    // X-Token header"). withZaiAuthRetry recreates the client (which
    // re-reads the token from disk) and retries as soon as the token has
    // actually changed, with an escalating backoff budget.
    let response: { text?: string };
    try {
      response = await withZaiAuthRetry(
        (zai) => zai.audio.asr.create({ file_base64: audio_base64 }),
        AUTH_DELAYS_VOICE
      );
    } catch (error) {
      console.error("[/api/asr] Z.ai ASR failed:", error);
      reportSignal("ai", false, "asr", error);
      if (isRateLimitError(error)) {
        return NextResponse.json(
          { error: "The voice service is briefly rate-limited (usage quota). It recovers on its own — please try again in a little while." },
          { status: 429 }
        );
      }
      if (isTransientAuthError(error)) {
        return NextResponse.json(
          { error: "The voice service was busy refreshing its credentials for longer than expected. Please try speaking once more." },
          { status: 503 }
        );
      }
      throw error;
    }
    const text = (response?.text ?? "").trim();

    if (!text) {
      return NextResponse.json({ error: "No speech detected in audio", text: "" }, { status: 422 });
    }

    reportSignal("ai", true, "asr");

    return NextResponse.json({
      text,
      provider: "zai",
      fallback: isDeepgramConfigured() ? "Deepgram STT was unavailable; used the built-in recognizer instead." : undefined,
    });
  } catch (error) {
    console.error("[/api/asr]", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Transcription failed" },
      { status: 500 }
    );
  }
}
