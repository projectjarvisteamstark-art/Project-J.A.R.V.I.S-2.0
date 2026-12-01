import { NextRequest, NextResponse } from "next/server";
import { reportSignal } from "@/lib/jarvis/health-signal";

const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

/** Speech-to-text through Groq Whisper. The API key remains server-side. */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const audioBase64 = typeof body?.audio_base64 === "string" ? body.audio_base64 : "";
    if (!audioBase64) {
      return NextResponse.json({ error: "audio_base64 is required" }, { status: 400 });
    }
    if (audioBase64.length > MAX_AUDIO_BYTES * 1.4) {
      return NextResponse.json({ error: "audio payload too large" }, { status: 413 });
    }

    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: "Groq is not configured. Add GROQ_API_KEY in Vercel Environment Variables." }, { status: 503 });
    }

    const bytes = Buffer.from(audioBase64, "base64");
    if (bytes.length > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: "audio payload too large" }, { status: 413 });
    }

    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(bytes)], { type: "audio/wav" }), "recording.wav");
    form.append("model", process.env.GROQ_STT_MODEL || "whisper-large-v3-turbo");
    form.append("response_format", "json");
    form.append("language", "en");

    const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      cache: "no-store",
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Groq transcription failed (${response.status}): ${detail.slice(0, 400)}`);
    }

    const result = await response.json() as { text?: string };
    const text = (result.text ?? "").trim();
    if (!text) {
      return NextResponse.json({ error: "No speech detected in audio", text: "", provider: "groq" }, { status: 422 });
    }
    reportSignal("ai", true, "asr");
    return NextResponse.json({ text, provider: "groq" });
  } catch (error) {
    reportSignal("ai", false, "asr", error);
    console.error("[/api/asr]", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Transcription failed" },
      { status: 502 }
    );
  }
}
