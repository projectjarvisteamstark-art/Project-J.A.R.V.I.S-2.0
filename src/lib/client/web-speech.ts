"use client";

/**
 * Browser-native Web Speech wrappers (no server, no platform quota).
 *
 * The Z.ai platform quota can be exhausted for long windows (429), which
 * used to break voice input entirely. The browser's built-in
 * SpeechRecognition engine transcribes live in-page and needs no quota,
 * so it is the primary STT path when available; the MediaRecorder +
 * /api/asr pipeline remains as fallback. speechSynthesis likewise keeps
 * JARVIS talking when the server voice pipeline is unavailable.
 */

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

/** The browser's SpeechRecognition constructor, or null when unsupported. */
export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** True when live in-browser speech recognition is available. */
export function isWebSpeechSTTAvailable(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

/** Fresh recognizer instance, or null when unsupported. */
export function createSpeechRecognizer(): SpeechRecognitionLike | null {
  const Ctor = getSpeechRecognitionCtor();
  return Ctor ? new Ctor() : null;
}

/** True when the browser can speak via speechSynthesis. */
export function isBrowserTTSAvailable(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

/**
 * Prefer a deep British male voice for the JARVIS delivery (Daniel,
 * George and Ryan are the stock en-GB male voices on Apple/Windows/
 * Android). Falls back to any male English voice, then any English
 * voice, then whatever the platform offers.
 */
function pickVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return null;
  const english = voices.filter((v) => v.lang?.toLowerCase().startsWith("en"));
  if (english.length === 0) return voices[0];
  const maleish = /male|daniel|george|ryan|arthur|oliver|guy|james|fred/i;
  const british = english.filter((v) => v.lang?.toLowerCase().startsWith("en-gb"));
  const britishMale = british.find((v) => maleish.test(v.name));
  if (britishMale) return britishMale;
  const male = english.find((v) => maleish.test(v.name));
  if (male) return male;
  return british[0] ?? english[0];
}

/**
 * Speak text through the browser's speechSynthesis engine.
 * Resolves when done (or immediately when interrupted via `onInterrupted`).
 */
export function browserSpeak(
  text: string,
  rate: number,
  onInterrupted: () => boolean
): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !text.trim()) {
      resolve();
      return;
    }
    const synth = window.speechSynthesis;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = Math.max(0.5, Math.min(2, rate));
    // Deeper register: the baritone timbre of the film JARVIS.
    utterance.pitch = 0.75;
    utterance.volume = 0.95;
    const voice = pickVoice();
    if (voice) utterance.voice = voice;

    let settled = false;
    let poll = 0;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearInterval(poll);
      resolve();
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    poll = window.setInterval(() => {
      if (onInterrupted()) {
        synth.cancel();
        finish();
      }
    }, 120);
    synth.speak(utterance);
  });
}
