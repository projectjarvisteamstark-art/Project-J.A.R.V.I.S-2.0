import { NextRequest, NextResponse } from "next/server";
import { getSettings } from "@/lib/jarvis/orchestrator";
import { AVAILABLE_VOICES, DEFAULT_SETTINGS } from "@/lib/jarvis/types";
import { AUTH_DELAYS_VOICE, withZaiAuthRetry } from "@/lib/jarvis/zai-auth";
import { DEEPGRAM_TTS_CHUNK_MAX, DEEPGRAM_VOICES, deepgramSpeak, isDeepgramConfigured, resolveDeepgramVoice } from "@/lib/jarvis/deepgram";
import {
  DEFAULT_FISH_VOICE,
  FISH_TTS_CHUNK_MAX,
  FISH_VOICES,
  fishSpeak,
  isFishAudioConfigured,
  resolveFishVoice,
} from "@/lib/jarvis/fish-audio";
import { isRateLimitError, reportSignal } from "@/lib/jarvis/health-signal";

const ZAI_CHUNK_MAX = 1000; // Z.ai TTS API limit is 1024 characters
const MAX_CHUNKS = 8;

/**
 * Split text into sentence-aligned chunks under the provider limit.
 * Splits only at sentence boundaries (and newlines) so Fish Audio inline
 * markers ([stage directions], <whisper>...</whisper>, <|phoneme...|>)
 * are never cut in half mid-chunk.
 */
export function splitTextIntoChunks(text: string, maxLength: number): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?]+[.!?]+/g) ?? [clean];

  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if ((current + sentence).length <= maxLength) {
      current += sentence;
    } else {
      if (current) chunks.push(current.trim());
      if (sentence.length > maxLength) {
        for (let i = 0; i < sentence.length; i += maxLength) {
          chunks.push(sentence.slice(i, i + maxLength).trim());
        }
        current = "";
      } else {
        current = sentence;
      }
    }
  }
  if (current) chunks.push(current.trim());
  return chunks.slice(0, MAX_CHUNKS);
}

interface AudioChunk {
  mime: string;
  data: string; // base64
  provider: "fish" | "deepgram" | "zai";
}

/** Map with a concurrency cap, preserving order. */
async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * POST /api/tts
 * Body: { text: string, voice?: string, speed?: number }
 *
 * Provider routing:
 *   1. Fish Audio S2.1 Pro with the cloned JARVIS reference voice — the
 *      primary engine, and the only one that performs the expressive
 *      markers ([stage directions], <whisper>, phonemes).
 *   2. Deepgram Aura TTS as fallback.
 *   3. Z.ai TTS as last resort.
 *
 * Returns: { provider, voice, chunks: AudioChunk[], fallback?: string }
 * Chunks are played sequentially by the client, enabling barge-in
 * interruption between chunks.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const text = typeof body?.text === "string" ? body.text.trim() : "";

    if (!text) {
      return NextResponse.json({ error: "text is required" }, { status: 400 });
    }

    const settings = await getSettings();
    const requestedVoice = typeof body?.voice === "string" ? body.voice : null;
    const requestedSpeed = typeof body?.speed === "number" ? body.speed : null;

    let speed = requestedSpeed ?? (settings.speed ? Number(settings.speed) : 1.0);
    if (!Number.isFinite(speed) || speed < 0.5 || speed > 2.0) speed = 1.0;

    const voice =
      requestedVoice &&
      (isFishAudioConfigured() && FISH_VOICES.some((v) => v.id === requestedVoice) ||
        DEEPGRAM_VOICES.some((v) => v.id === requestedVoice) ||
        AVAILABLE_VOICES.some((v) => v.id === requestedVoice))
        ? requestedVoice
        : settings.voice ?? DEFAULT_SETTINGS.voice;

    // -------- Fish Audio path (primary) --------
    // When Fish Audio is configured, the cloned JARVIS reference voice is
    // the engine of record: it renders the expressive markers the model
    // emits. Other selected voices only serve as fallbacks.
    const fishVoice = isFishAudioConfigured()
      ? resolveFishVoice(voice) ?? DEFAULT_FISH_VOICE
      : resolveFishVoice(voice);
    if (fishVoice) {
      try {
        const chunks = splitTextIntoChunks(text, FISH_TTS_CHUNK_MAX);
        if (chunks.length === 0) {
          return NextResponse.json({ error: "No speakable text" }, { status: 400 });
        }
        // Synthesize chunks in parallel (concurrency-capped) so multi-chunk
        // replies return in roughly one request's latency instead of N.
        const audioChunks = await mapPool(chunks, 3, async (chunk) => {
          const mp3 = await fishSpeak(chunk, fishVoice);
          return { mime: "audio/mpeg", data: mp3.toString("base64"), provider: "fish" as const };
        });
        reportSignal("ai", true, "tts");
        // Playback rate (speed) is applied client-side for Fish audio.
        return NextResponse.json({ provider: "fish", voice: fishVoice.id, speed, chunks: audioChunks });
      } catch (error) {
        console.error("[/api/tts] Fish Audio failed, falling back to Deepgram/Z.ai:", error);
        // Fall through to the fallback providers below.
      }
    }

    // -------- Deepgram Aura path --------
    const deepgramVoice = isDeepgramConfigured() ? resolveDeepgramVoice(voice) : null;
    if (deepgramVoice) {
      try {
        const chunks = splitTextIntoChunks(text, DEEPGRAM_TTS_CHUNK_MAX);
        if (chunks.length === 0) {
          return NextResponse.json({ error: "No speakable text" }, { status: 400 });
        }
        const audioChunks = await mapPool(chunks, 3, async (chunk) => {
          const mp3 = await deepgramSpeak(chunk, deepgramVoice.model);
          return { mime: "audio/mpeg", data: mp3.toString("base64"), provider: "deepgram" as const };
        });
        reportSignal("ai", true, "tts");
        return NextResponse.json({ provider: "deepgram", voice, speed, chunks: audioChunks });
      } catch (error) {
        console.error("[/api/tts] Deepgram failed, falling back to Z.ai TTS:", error);
        // Fall through to the Z.ai provider below with its voice.
      }
    }

    // -------- Z.ai path --------
    const zaiVoice = resolveZaiVoiceId(voice);
    const chunks = splitTextIntoChunks(text, ZAI_CHUNK_MAX);
    if (chunks.length === 0) {
      return NextResponse.json({ error: "No speakable text" }, { status: 400 });
    }

    const audioChunks: AudioChunk[] = [];
    try {
      for (const chunk of chunks) {
        const response = await withZaiAuthRetry(
          (zai) =>
            zai.audio.tts.create({
              input: chunk,
              voice: zaiVoice,
              speed,
              response_format: "wav",
              stream: false,
            }),
          AUTH_DELAYS_VOICE
        );
        const arrayBuffer = await response.arrayBuffer();
        audioChunks.push({ mime: "audio/wav", data: Buffer.from(new Uint8Array(arrayBuffer)).toString("base64"), provider: "zai" });
      }
    } catch (error) {
      console.error("[/api/tts] Z.ai TTS failed:", error);
      reportSignal("ai", false, "tts", error);
      if (isRateLimitError(error)) {
        return NextResponse.json(
          { error: "The voice service is briefly rate-limited (usage quota). It recovers on its own — please try again in a little while." },
          { status: 429 }
        );
      }
      throw error;
    }
    reportSignal("ai", true, "tts");

    return NextResponse.json({
      provider: "zai",
      voice: zaiVoice,
      speed,
      chunks: audioChunks,
      fallback:
        fishVoice || deepgramVoice
          ? "Fish Audio / Deepgram TTS were unavailable; used the built-in voice instead."
          : undefined,
    });
  } catch (error) {
    console.error("[/api/tts]", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Speech synthesis failed" },
      { status: 500 }
    );
  }
}

/** Map a qualified/plain voice id to a valid Z.ai voice id. */
function resolveZaiVoiceId(voice: string): string {
  if (voice.startsWith("dg:") || voice.startsWith("fish:")) {
    // Another provider's voice was requested but is unavailable/misconfigured:
    // use the default Z.ai voice (JAM is the closest match there).
    return DEFAULT_SETTINGS.voice.startsWith("dg:") || DEFAULT_SETTINGS.voice.startsWith("fish:")
      ? "jam"
      : DEFAULT_SETTINGS.voice;
  }
  return AVAILABLE_VOICES.some((v) => v.id === voice) ? voice : DEFAULT_SETTINGS.voice;
}
