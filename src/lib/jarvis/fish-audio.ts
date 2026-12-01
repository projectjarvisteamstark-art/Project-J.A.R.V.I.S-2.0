/**
 * Fish Audio voice provider (server-side only).
 *
 * TTS via POST https://api.fish.audio/v1/tts using a cloned "JARVIS"
 * reference voice (reference_id). The model is S2.1 Pro (free tier).
 *
 * Fish Audio supports expressive inline markers inside the text:
 *   - Stage directions in plain words in brackets:  [calm, measured]
 *   - Whisper tags around single words:              <whisper>now.</whisper>
 *   - Phoneme tags:                                  <|phoneme_start|>...<|phoneme_end|>
 * The LLM system prompt instructs the model to emit these markers so the
 * spoken delivery carries emotion and nuance.
 *
 * The API key lives exclusively in the server environment (.env) and is
 * never exposed to the browser: all calls are proxied through /api/tts.
 */

const FISH_AUDIO_API_KEY = process.env.FISH_AUDIO_API_KEY;

export function isFishAudioConfigured(): boolean {
  return Boolean(FISH_AUDIO_API_KEY && FISH_AUDIO_API_KEY.trim().length > 0);
}

/** Conservative per-request text limit for the S2.1 Pro model. */
export const FISH_TTS_CHUNK_MAX = 800;

/**
 * Qualified voice ids (provider-prefixed). The single reference voice is
 * the user's cloned JARVIS voice on Fish Audio.
 */
export interface FishVoice {
  id: string;
  referenceId: string;
  model: string;
  label: string;
}

export const FISH_VOICES: FishVoice[] = [
  {
    id: "fish:jarvis",
    referenceId: "b4e12dd709704fdbb847c3fc9c6ff0e4",
    model: "s2.1-pro-free",
    label: "JARVIS — Fish Audio reference voice (expressive, recommended)",
  },
];

export function resolveFishVoice(voiceId: string): FishVoice | null {
  return FISH_VOICES.find((v) => v.id === voiceId) ?? null;
}

/** Default Fish voice when none was explicitly selected. */
export const DEFAULT_FISH_VOICE = FISH_VOICES[0];

/**
 * Synthesize one chunk of marked-up text with a Fish Audio reference
 * voice. Returns MP3 audio bytes.
 */
export async function fishSpeak(text: string, voice: FishVoice): Promise<Buffer> {
  const res = await fetch("https://api.fish.audio/v1/tts", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${FISH_AUDIO_API_KEY}`,
      "Content-Type": "application/json",
      model: voice.model,
    },
    body: JSON.stringify({
      text,
      reference_id: voice.referenceId,
      format: "mp3",
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Fish Audio TTS failed (${res.status}): ${body.slice(0, 200)}`);
  }

  const arrayBuffer = await res.arrayBuffer();
  const buffer = Buffer.from(new Uint8Array(arrayBuffer));
  if (buffer.length < 512) {
    throw new Error(`Fish Audio TTS returned no audio (${buffer.length} bytes)`);
  }
  return buffer;
}
