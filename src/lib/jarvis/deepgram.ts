/**
 * Deepgram voice provider (server-side only).
 *
 * - TTS: Aura voices via POST /v1/speak  (MP3 response)
 * - STT: Nova-3 via POST /v1/listen     (WAV/PCM/MPEG input)
 *
 * The API key lives exclusively in the server environment (.env) and is
 * never exposed to the browser: all calls are proxied through our own
 * API routes.
 */

const DEEPGRAM_API_KEY = process.env.DEEPGRAM_API_KEY;

export function isDeepgramConfigured(): boolean {
  return Boolean(DEEPGRAM_API_KEY && DEEPGRAM_API_KEY.trim().length > 0);
}

/** Aura TTS input limit is 2000 characters per request. */
export const DEEPGRAM_TTS_CHUNK_MAX = 1900;

/**
 * Qualified voice ids (provider-prefixed). Draco is the deep, commanding
 * British male voice of the Aura-2 lineup — the definitive Paul Bettany
 * JARVIS register. Orion is the closest American alternative.
 */
export const DEEPGRAM_VOICES = [
  { id: "dg:aura-2-draco-en", model: "aura-2-draco-en", label: "DRACO — deep commanding British male (recommended)" },
  { id: "dg:aura-2-orion-en", model: "aura-2-orion-en", label: "ORION — deep calm American male" },
  { id: "dg:aura-2-atlas-en", model: "aura-2-atlas-en", label: "ATLAS — authoritative baritone" },
  { id: "dg:aura-orion-en", model: "aura-orion-en", label: "ORION (v1) — classic baritone" },
  { id: "dg:aura-helios-en", model: "aura-helios-en", label: "HELIOS — clear articulate male" },
];

export function resolveDeepgramVoice(voiceId: string): { model: string } | null {
  const found = DEEPGRAM_VOICES.find((v) => v.id === voiceId);
  return found ? { model: found.model } : null;
}

/**
 * Synthesize one chunk of text with an Aura voice.
 * Returns MP3 audio bytes.
 */
export async function deepgramSpeak(text: string, voiceModel: string): Promise<Buffer> {
  const res = await fetch(`https://api.deepgram.com/v1/speak?model=${encodeURIComponent(voiceModel)}`, {
    method: "POST",
    headers: {
      Authorization: `Token ${DEEPGRAM_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Deepgram TTS failed (${res.status}): ${body.slice(0, 200)}`);
  }
  const arrayBuffer = await res.arrayBuffer();
  return Buffer.from(new Uint8Array(arrayBuffer));
}

/** Detect the audio MIME type from magic bytes (WAV vs MP3). */
function detectContentType(buffer: Buffer): string {
  if (buffer.length >= 4 && buffer.toString("ascii", 0, 4) === "RIFF") return "audio/wav";
  // MP3: ID3 tag or MPEG frame sync (0xFFEx)
  if (buffer.length >= 3 && buffer.toString("ascii", 0, 3) === "ID3") return "audio/mpeg";
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return "audio/mpeg";
  return "audio/wav"; // assume PCM WAV by default
}

/**
 * Transcribe audio (WAV or MP3 bytes) with Nova-3. Returns the transcript.
 */
export async function deepgramListen(audioBuffer: Buffer): Promise<string> {
  const res = await fetch("https://api.deepgram.com/v1/listen?model=nova-3&language=en&smart_format=true", {
    method: "POST",
    headers: {
      Authorization: `Token ${DEEPGRAM_API_KEY}`,
      "Content-Type": detectContentType(audioBuffer),
    },
    body: new Uint8Array(audioBuffer),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Deepgram STT failed (${res.status}): ${body.slice(0, 200)}`);
  }
  const data = (await res.json()) as {
    results?: { channels?: { alternatives?: { transcript?: string }[] }[] };
  };
  return (data.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "").trim();
}
