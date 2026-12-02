"use client";

import { create } from "zustand";
import { blobToWavBase64 } from "@/lib/client/audio";
import { GESTURE_ACTIONS, type GestureId } from "@/lib/client/gestures";
import { MOTION_ACTIONS, type MotionEventId } from "@/lib/client/dynamic-gestures";
import {
  toggleHoloSpin,
  zoomHologram,
  holoControl,
  resetHologram,
  stepHoloSpinSpeed,
  captureHologram,
} from "@/lib/client/holo-control";
import { browserSpeak, createSpeechRecognizer, type SpeechRecognitionLike } from "@/lib/client/web-speech";
import { stripSpeechMarkers } from "@/lib/client/speech-markers";

export type JarvisStatus =
  | "idle"
  | "listening"
  | "processing"
  | "thinking"
  | "speaking"
  | "executing"
  | "error";

export type JarvisView =
  | "dashboard"
  | "conversations"
  | "memory"
  | "tasks"
  | "notes"
  | "integrations"
  | "settings"
  | "system";

export interface UiToolCall {
  tool: string;
  arguments: Record<string, unknown>;
  allowed: boolean;
  result: unknown;
}

export interface UiMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  toolCalls?: UiToolCall[] | null;
  createdAt?: string;
  pending?: boolean;
}

export interface JarvisSettings {
  voice: string;
  speed: string;
  speechEnabled: string;
  wakeWordEnabled: string;
  systemPromptExtra: string;
  addressAs: string;
  timezone: string;
  handsControlEnabled: string;
}

export interface HandsState {
  camera: "off" | "starting" | "on" | "denied" | "unsupported" | "error";
  /** Human-readable reason for the blocked/error state. */
  cameraError: string | null;
  /** True when MediaPipe currently sees a hand (even unrecognized). */
  handSeen: boolean;
  gesture: GestureId | null;
  /** Active two-hand gesture mode (pinch-spread / two palms). */
  dual: "pinch_spread" | "two_palms" | null;
  holdProgress: number;
  lastAction: string | null;
  lastActionAt: number;
}

const DEFAULTS: JarvisSettings = {
  voice: "jam",
  speed: "0.95",
  speechEnabled: "true",
  wakeWordEnabled: "false",
  systemPromptExtra: "",
  addressAs: "Sir",
  timezone: "Asia/Dubai",
  handsControlEnabled: "false",
};

interface HealthState {
  status: "checking" | "online" | "degraded" | "offline";
  services: Record<string, { status: string; detail?: string }>;
  checkedAt: string | null;
}

interface JarvisState {
  view: JarvisView;
  status: JarvisStatus;
  statusMessage: string;
  messages: UiMessage[];
  conversationId: string | null;
  settings: JarvisSettings;
  settingsLoaded: boolean;
  micPermission: "unknown" | "granted" | "denied" | "unavailable";
  isRecording: boolean;
  recordingSecs: number;
  audioLevel: number; // 0..1 live mic amplitude
  health: HealthState;
  speakingText: string | null;
  hands: HandsState;
  // actions
  setView: (v: JarvisView) => void;
  setHands: (partial: Partial<HandsState>) => void;
  runGestureAction: (gesture: GestureId) => void;
  runMotionAction: (motion: MotionEventId) => void;
  runTwoHandAction: (kind: "pinch_spread" | "two_palms") => void;
  cycleView: (dir: 1 | -1) => void;
  sendText: (text: string) => Promise<void>;
  toggleRecording: () => void;
  startRecording: () => Promise<void>;
  stopRecording: () => Promise<void>;
  speak: (text: string) => Promise<void>;
  stopSpeaking: () => void;
  loadConversation: (id: string) => Promise<void>;
  startNewConversation: () => void;
  clearActiveConversation: () => void;
  refreshHealth: () => Promise<void>;
  loadSettings: () => Promise<void>;
  saveSettings: (values: Partial<JarvisSettings>) => Promise<void>;
}

// ---------- module-scope speech engine (not reactive state) ----------
let currentAudio: HTMLAudioElement | null = null;
let speakToken = 0;

// ---------- streaming speech pipeline ----------
/** Sentences waiting to be synthesized and played, in order. */
let speechQueue: string[] = [];
/** Only one pump loop runs at a time. */
let pumpActive = false;
/** Safety cap so runaway replies cannot queue endless TTS calls. */
const MAX_SPEECH_SENTENCES = 14;
/** Pause between spoken sentences — short: Fish Audio already renders a
 * natural pause at punctuation, so this only pads the transition. */
const SENTENCE_GAP_MS = 140;
/** Consecutive sentences are batched into one TTS request up to this many
 * characters (comfortably inside the provider's chunk limit). One network
 * round-trip for several sentences means no long silence after each full
 * stop — the model's own punctuation pacing stays natural and short. */
const SPEECH_BATCH_MAX_CHARS = 600;

type SetState = (partial: Partial<JarvisState>) => void;
type GetState = () => JarvisState;

/** Fetch synthesized audio for one sentence. Any failure (e.g. the
 *  platform quota being exhausted) falls back to the browser's built-in
 *  speech engine so JARVIS keeps talking regardless. */
async function requestTts(text: string, voice: string, speed: number): Promise<AudioChunk[]> {
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice, speed }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error ?? "TTS failed");
    if (data.fallback) console.warn("[JARVIS voice]", data.fallback);
    return data.chunks as AudioChunk[];
  } catch (error) {
    console.warn("[JARVIS voice] server voice unavailable — using the browser speech engine:", error);
    return [{ mime: "browser-tts", data: text }];
  }
}

/**
 * Speech pump: synthesizes and plays queued sentences one at a time.
 * The first sentence is requested the moment it completes streaming, so
 * JARVIS starts speaking while the rest of the reply is still generating.
 */
async function pumpSpeech(set: SetState, get: GetState) {
  if (pumpActive) return;
  pumpActive = true;
  const token = speakToken;
  const speed = Number(get().settings.speed) || 1;
  const voice = get().settings.voice;
  try {
    while (speechQueue.length > 0 && speakToken === token) {
      // Batch consecutive sentences into one synthesis request so full
      // stops and commas only produce the model's natural (short) pause —
      // not a network round-trip worth of silence after every sentence.
      const sentence = speechQueue.shift()!;
      let batch = sentence;
      while (speechQueue.length > 0 && `${batch} ${speechQueue[0]}`.length <= SPEECH_BATCH_MAX_CHARS) {
        batch += ` ${speechQueue.shift()!}`;
      }
      try {
        const chunks = await requestTts(batch, voice, speed);
        for (const chunk of chunks) {
          if (speakToken !== token) return; // interrupted
          await playAudioChunk(chunk, token, 0.9, speed, batch);
        }
        // Brief breath between synthesis batches (interruptible, so
        // barge-in stays instant).
        if (speechQueue.length > 0 && speakToken === token) {
          const gapStart = Date.now();
          while (Date.now() - gapStart < SENTENCE_GAP_MS && speakToken === token) {
            await new Promise<void>((r) => window.setTimeout(r, 60));
          }
        }
      } catch (error) {
        // Skip the failed sentence; keep the conversation flowing.
        console.warn("[JARVIS voice] sentence skipped:", error);
      }
    }
  } finally {
    pumpActive = false;
    if (speakToken === token) {
      set({ speakingText: null });
      if (get().status === "speaking") set({ status: "idle", statusMessage: "All systems idle" });
    }
  }
}

/** Queue one piece of text for speech and start the pump if idle. */
function enqueueSpeech(text: string, set: SetState, get: GetState) {
  const clean = speechFriendly(text).trim();
  if (!clean || speechQueue.length >= MAX_SPEECH_SENTENCES) return;
  speechQueue.push(clean);
  set({ status: "speaking", statusMessage: "Responding", speakingText: clean });
  void pumpSpeech(set, get);
}

// ---------- request watchdog ----------
/** Abort controller for the in-flight chat request (timeout / user abort). */
let chatAbort: AbortController | null = null;
/** Overall ceiling for one chat turn (tools + retries can take a while). */
const CHAT_TIMEOUT_MS = 150_000;
/** No stream activity at all for this long = the stream is dead. */
const STALL_TIMEOUT_MS = 45_000;

interface AudioChunk {
  mime: string;
  data: string;
}

function speechFriendly(text: string): string {
  // Fish Audio expressive markers ([stage directions], <whisper>,
  // <|phoneme_start|>...<|phoneme_end|>) must survive this cleaning —
  // Fish Audio performs them at synthesis time. Only markdown
  // decoration is removed; the character classes deliberately never
  // touch the < > | brackets the markers need.
  return text
    .replace(/```[\s\S]*?```/g, " (code omitted) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[#*_]+(?=[\s.,;:!?)]|$)/g, "")
    .replace(/\[(.*?)\]\((.*?)\)/g, "$1")
    .replace(/^\s*[-•]+\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extract completed speakable sentences from a growing text buffer.
 * A sentence ends at .!? followed by whitespace/end, at a newline, or
 * immediately before a closing Fish Audio tag (</whisper> or
 * <|phoneme_end|>), so inline markers are never split from their
 * sentence.
 * Returns the completed sentences and the remaining partial text.
 */
function drainSentences(buffer: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let rest = buffer;
  for (;;) {
    const m = rest.match(/^[\s\S]*?(?:[.!?]+(?:<\/whisper>|<\|phoneme_end\|>|\s|$)|\n)/);
    if (!m) break;
    const chunk = m[0];
    rest = rest.slice(chunk.length);
    const cleaned = chunk.replace(/\s+/g, " ").trim();
    if (cleaned.length >= 10) sentences.push(cleaned); // skip noise/newlines
  }
  return { sentences, rest };
}

function playAudioChunk(
  chunk: AudioChunk,
  token: number,
  volume: number,
  rate: number,
  fallbackText: string
): Promise<void> {
  // Browser-native engine chunk: the text itself is spoken locally. The
  // browser cannot perform Fish Audio markers, so they are stripped first.
  if (chunk.mime === "browser-tts") {
    return browserSpeak(stripSpeechMarkers(chunk.data), rate, () => speakToken !== token);
  }
  return new Promise((resolve) => {
    const audio = new Audio(`data:${chunk.mime};base64,${chunk.data}`);
    audio.volume = Math.max(0, Math.min(1, volume));
    if (rate >= 0.5 && rate <= 2) audio.playbackRate = rate;
    currentAudio = audio;
    let settled = false;
    let poll = 0;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearInterval(poll);
      resolve();
    };
    const fallbackToBrowser = () => {
      if (settled) return;
      settled = true;
      window.clearInterval(poll);
      audio.pause();
      // Keep JARVIS audible if a provider returns audio the browser cannot play.
      void browserSpeak(stripSpeechMarkers(fallbackText), rate, () => speakToken !== token).then(resolve);
    };
    audio.onended = finish;
    audio.onerror = fallbackToBrowser;
    poll = window.setInterval(() => {
      if (speakToken !== token) {
        audio.pause();
        finish();
      }
    }, 120);
    void audio.play().catch(fallbackToBrowser);
  });
}

// ---------- module-scope recorder engine ----------
let mediaRecorder: MediaRecorder | null = null;
let audioCtx: AudioContext | null = null;
let levelRaf = 0;
let recordedChunks: Blob[] = [];
let recordTimer = 0;

// ---------- module-scope browser speech engine ----------
let speechRec: SpeechRecognitionLike | null = null;
let speechSecs = 0;

function cleanupSpeechRecognizer() {
  speechRec = null;
  window.clearInterval(recordTimer);
  speechSecs = 0;
}

function cleanupRecorder() {
  if (levelRaf) cancelAnimationFrame(levelRaf);
  if (audioCtx) {
    audioCtx.close().catch(() => undefined);
    audioCtx = null;
  }
  mediaRecorder = null;
  window.clearInterval(recordTimer);
}

/**
 * MediaRecorder + /api/asr pipeline — the fallback STT path used when
 * the browser has no built-in SpeechRecognition engine. Records up to
 * 60s, then transcribes server-side.
 */
async function startRecorderPipeline(set: SetState, get: GetState) {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    set({ micPermission: "unavailable" });
    return;
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    set({ micPermission: "denied" });
    return;
  }
  set({ micPermission: "granted" });

  try {
    recordedChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) recordedChunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(recordedChunks, { type: mediaRecorder?.mimeType ?? "audio/webm" });
      void handleRecordedBlob(blob, set, get);
    };

    // Live amplitude for the HUD
    audioCtx = new AudioContext();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const buf = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      set({ audioLevel: Math.min(1, Math.sqrt(sum / buf.length) * 3) });
      levelRaf = requestAnimationFrame(tick);
    };
    levelRaf = requestAnimationFrame(tick);

    mediaRecorder.start();

    let secs = 0;
    set({ isRecording: true, status: "listening", statusMessage: "Listening", recordingSecs: 0 });
    recordTimer = window.setInterval(() => {
      secs++;
      set({ recordingSecs: secs });
      if (secs >= 60 && mediaRecorder?.state === "recording") {
        // Auto-stop at 60s: capture the recorder, clean up the analyser/
        // AudioContext/timer, then stop so onstop fires and the blob is
        // processed — same cleanup path as a manual stop, no leaks.
        const recorder = mediaRecorder;
        cleanupRecorder();
        set({ isRecording: false, audioLevel: 0, status: "processing", statusMessage: "Transcribing" });
        recorder.stop();
      }
    }, 1000);
  } catch {
    cleanupRecorder();
    set({ status: "error", statusMessage: "Microphone initialization failed" });
  }
}

export const useJarvis = create<JarvisState>((set, get) => ({
  view: "dashboard",
  status: "idle",
  statusMessage: "All systems idle",
  messages: [],
  conversationId: null,
  settings: DEFAULTS,
  settingsLoaded: false,
  micPermission: "unknown",
  isRecording: false,
  recordingSecs: 0,
  audioLevel: 0,
  health: { status: "checking", services: {}, checkedAt: null },
  speakingText: null,
  hands: { camera: "off", cameraError: null, handSeen: false, gesture: null, dual: null, holdProgress: 0, lastAction: null, lastActionAt: 0 },

  setView: (v) => set({ view: v }),

  setHands: (partial) => set({ hands: { ...get().hands, ...partial } }),

  /** Cycle the sidebar view (swipes / L-shape gesture). */
  cycleView: (dir) => {
    const order: JarvisView[] = [
      "dashboard",
      "conversations",
      "memory",
      "tasks",
      "notes",
      "integrations",
      "system",
    ];
    const i = order.indexOf(get().view);
    const next = order[(i + dir + order.length) % order.length];
    set({ view: next });
  },

  /** Execute the JARVIS command bound to a recognized hand gesture. */
  runGestureAction: (gesture) => {
    let actionLabel = GESTURE_ACTIONS[gesture];
    switch (gesture) {
      case "open_palm":
        // Hands-free voice command: open palm begins listening.
        void get().startRecording();
        break;
      case "fist":
        // Silence everything: stop recording and speech.
        if (get().isRecording) void get().stopRecording();
        get().stopSpeaking();
        actionLabel = "SILENCED";
        break;
      case "thumbs_up":
        get().startNewConversation();
        break;
      case "point":
        // Point-and-steer is continuous hologram rotation, handled in
        // the hands-control render loop — no action, no AI prompt.
        break;
      case "three":
        zoomHologram(1.18);
        actionLabel = "ZOOM IN";
        break;
      case "rock":
        zoomHologram(1 / 1.18);
        actionLabel = "ZOOM OUT";
        break;
      case "thumbs_down":
        resetHologram();
        actionLabel = "HOLOGRAM RESET";
        break;
      case "shaka":
        toggleHoloSpin();
        actionLabel = holoControl.spin ? "AUTO-SPIN ON" : "AUTO-SPIN OFF";
        break;
      case "l_shape":
        get().cycleView(1);
        actionLabel = `VIEW: ${get().view.toUpperCase()}`;
        break;
      case "peace":
        get().setView(get().view === "system" ? "dashboard" : "system");
        break;
      case "pinch": {
        const next = get().settings.speechEnabled === "true" ? "false" : "true";
        void get().saveSettings({ speechEnabled: next });
        actionLabel = next === "true" ? "VOICE RESUMED" : "VOICE MUTED";
        break;
      }
    }
    set({
      hands: { ...get().hands, lastAction: actionLabel, lastActionAt: Date.now(), gesture: null, holdProgress: 0 },
    });
  },

  /** Execute the JARVIS command bound to a MOVEMENT gesture (swipe,
   *  push, pull, traced circle) — the trajectory-based vocabulary. */
  runMotionAction: (motion) => {
    let actionLabel = MOTION_ACTIONS[motion];
    switch (motion) {
      case "swipe_left":
        get().cycleView(-1);
        actionLabel = `PREVIOUS VIEW: ${get().view.toUpperCase()}`;
        break;
      case "swipe_right":
        get().cycleView(1);
        actionLabel = `NEXT VIEW: ${get().view.toUpperCase()}`;
        break;
      case "swipe_up":
        // Summon JARVIS: palm swept upward begins listening.
        void get().startRecording();
        actionLabel = "JARVIS AWAKE";
        break;
      case "swipe_down":
        // Dismiss: palm swept downward silences recording and speech.
        if (get().isRecording) void get().stopRecording();
        get().stopSpeaking();
        actionLabel = "JARVIS DISMISSED";
        break;
      case "push_in":
        zoomHologram(1.16);
        actionLabel = "ZOOM IN";
        break;
      case "pull_out":
        zoomHologram(1 / 1.16);
        actionLabel = "ZOOM OUT";
        break;
      case "circle_cw":
        holoControl.spin = true;
        stepHoloSpinSpeed(1.3);
        actionLabel = `SPIN x${holoControl.spinSpeed.toFixed(1)}`;
        break;
      case "circle_ccw":
        stepHoloSpinSpeed(1 / 1.3);
        actionLabel = `SPIN x${holoControl.spinSpeed.toFixed(1)}`;
        break;
    }
    set({
      hands: { ...get().hands, lastAction: actionLabel, lastActionAt: Date.now() },
    });
  },

  /** Execute a TWO-HAND gesture action (both palms, pinch-and-spread). */
  runTwoHandAction: (kind) => {
    let actionLabel = "";
    if (kind === "two_palms") {
      const ok = captureHologram();
      actionLabel = ok ? "HOLOGRAM CAPTURED" : "CAPTURE FAILED";
    } else if (kind === "pinch_spread") {
      actionLabel = "ZOOM VIA PINCH-SPREAD";
    }
    set({
      hands: { ...get().hands, lastAction: actionLabel, lastActionAt: Date.now() },
    });
  },

  async sendText(text) {
    const trimmed = text.trim();
    if (!trimmed || get().status === "processing" || get().status === "thinking") return;

    const userMsg: UiMessage = { id: `u-${Date.now()}`, role: "user", content: trimmed, createdAt: new Date().toISOString() };
    const pendingId = `p-${Date.now()}`;
    const pendingMsg: UiMessage = { id: pendingId, role: "assistant", content: "", pending: true };
    set({ messages: [...get().messages, userMsg, pendingMsg], status: "thinking", statusMessage: "Processing request" });

    const patchPending = (patch: Partial<UiMessage>) => {
      set({
        messages: get().messages.map((m) => (m.id === pendingId ? { ...m, ...patch } : m)),
      });
    };

    // Watchdog: abort the request if the stream stalls or the turn takes
    // absurdly long, so the UI can never get stuck on "processing".
    chatAbort = new AbortController();
    let lastActivity = Date.now();
    const activity = () => { lastActivity = Date.now(); };
    const watchdog = window.setInterval(() => {
      if (chatAbort?.signal.aborted) {
        window.clearInterval(watchdog);
        return;
      }
      const idleFor = Date.now() - lastActivity;
      if (idleFor > STALL_TIMEOUT_MS) {
        chatAbort?.abort();
        window.clearInterval(watchdog);
      }
    }, 5_000);
    const hardTimeout = window.setTimeout(() => {
      if (!chatAbort?.signal.aborted) chatAbort?.abort();
    }, CHAT_TIMEOUT_MS);
    const cleanupWatchdog = () => {
      window.clearInterval(watchdog);
      window.clearTimeout(hardTimeout);
    };

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({ conversationId: get().conversationId, message: trimmed }),
        signal: chatAbort.signal,
      });

      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error ?? "Chat failed");
      }

      // Consume the SSE stream frame by frame
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let sawFirstDelta = false;
      // Speech pipeline state: completed sentences are spoken while the
      // rest of the reply is still streaming.
      let speechBuffer = "";
      let speechStarted = false;

      const handleEvent = (payload: string) => {
        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(payload);
        } catch {
          return;
        }
        switch (evt.type) {
          case "meta":
            activity();
            if (typeof evt.conversationId === "string") set({ conversationId: evt.conversationId });
            break;
          case "status":
            activity();
            if (typeof evt.message === "string") set({ status: "executing", statusMessage: evt.message });
            break;
          case "ping":
            activity();
            break;
          case "tool": {
            activity();
            const invocation = evt.tool as UiToolCall | undefined;
            if (!invocation) break;
            const current = get().messages.find((m) => m.id === pendingId);
            const calls = [...(current?.toolCalls ?? []), invocation];
            patchPending({ toolCalls: calls });
            set({ status: "executing", statusMessage: "Executing tool" });
            break;
          }
          case "delta":
            activity();
            if (typeof evt.text === "string" && evt.text.length > 0) {
              if (!sawFirstDelta) {
                sawFirstDelta = true;
                set({ status: "thinking", statusMessage: "Composing response" });
              }
              const current = get().messages.find((m) => m.id === pendingId);
              patchPending({ content: (current?.content ?? "") + evt.text });
              // Queue finished sentences for speech as they stream in —
              // JARVIS starts speaking before the reply is complete.
              if (get().settings.speechEnabled === "true") {
                speechBuffer += evt.text;
                const drained = drainSentences(speechBuffer);
                speechBuffer = drained.rest;
                for (const sentence of drained.sentences) {
                  speechStarted = true;
                  enqueueSpeech(sentence, set, get);
                }
              }
            }
            break;
          case "done": {
            const reply = evt.reply as UiMessage | undefined;
            if (reply) {
              set({
                messages: get().messages.map((m) =>
                  m.id === pendingId
                    ? { id: reply.id, role: "assistant", content: reply.content, toolCalls: reply.toolCalls, createdAt: reply.createdAt }
                    : m
                ),
              });
            }
            break;
          }
          case "error":
            throw new Error(typeof evt.error === "string" ? evt.error : "Chat orchestration failed");
        }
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

      // Resolve the final assistant message (or keep whatever streamed)
      cleanupWatchdog();
      const msgs = get().messages;
      const finalMsg =
        msgs.find((m) => m.id === pendingId) ??
        [...msgs].reverse().find((m) => m.role === "assistant" && !m.pending);
      const finalContent = finalMsg?.content ?? "";
      if (!finalContent) {
        // No deltas received (defensive): error out
        throw new Error("Empty response from the brain");
      }

      // Speak the reply. Sentences already queued during streaming play
      // out now; flush any trailing partial sentence and, if nothing was
      // speakable at all, fall back to the full text.
      if (get().settings.speechEnabled === "true") {
        if (speechBuffer.trim().length >= 10) {
          speechStarted = true;
          enqueueSpeech(speechBuffer, set, get);
        }
        speechBuffer = "";
        if (!speechStarted) {
          await get().speak(speechFriendly(finalContent));
          return;
        }
      }
      if (get().status !== "speaking" && get().status !== "listening") {
        set({ status: "idle", statusMessage: "All systems idle" });
      }
    } catch (error) {
      cleanupWatchdog();
      const aborted = error instanceof DOMException && error.name === "AbortError";
      const raw = error instanceof Error ? error.message : "Communication failure";
      // A 429 means the platform usage quota is momentarily exhausted —
      // upstream already retried with backoff, so explain instead of
      // dumping the raw JSON error at the user.
      const rateLimited = /\b429\b|Too many requests/i.test(raw);
      const message = aborted
        ? "The response stream stalled — please try again"
        : rateLimited
          ? "The service is briefly rate-limited (usage quota). It recovers on its own — please try again in a little while."
          : /\b401\b|X-Token/i.test(raw)
            ? "The platform was rotating its credentials. Please send that again."
            : raw;
      // Drop an empty pending message; keep it if content already streamed
      const pendingNow = get().messages.find((m) => m.id === pendingId);
      set({
        status: "error",
        statusMessage: `Error: ${message}`,
        messages: pendingNow?.content
          ? [...get().messages]
          : get().messages.filter((m) => m.id !== pendingId),
      });
      if (!pendingNow?.content) {
        set({
          messages: [...get().messages, { id: `e-${Date.now()}`, role: "system", content: `Communication error: ${message}` }],
        });
      }
    }
  },

  async speak(text) {
    get().stopSpeaking();
    // Split into sentences and enqueue them all; the pump plays them in
    // order, requesting audio for each as needed.
    const { sentences, rest } = drainSentences(text);
    const parts = [...sentences];
    const tail = rest.trim();
    if (tail.length >= 10) parts.push(tail);
    if (parts.length === 0) return;
    for (const part of parts) {
      const clean = speechFriendly(part).trim();
      if (clean && speechQueue.length < MAX_SPEECH_SENTENCES) speechQueue.push(clean);
    }
    set({ status: "speaking", statusMessage: "Responding", speakingText: text });
    void pumpSpeech(set, get);
  },

  stopSpeaking() {
    speakToken++;
    speechQueue = []; // drop any pending sentences
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel(); // stop any browser-engine speech
    }
    if (currentAudio) {
      currentAudio.pause();
      currentAudio = null;
    }
    set({ speakingText: null });
    if (get().status === "speaking") set({ status: "idle", statusMessage: "Speech interrupted" });
  },

  toggleRecording() {
    if (get().isRecording) {
      void get().stopRecording();
    } else {
      void get().startRecording();
    }
  },

  async startRecording() {
    if (get().isRecording) return;
    // Barge-in: if JARVIS is speaking, stop speech immediately.
    if (get().status === "speaking") get().stopSpeaking();

    // PRIMARY ENGINE — the browser's built-in SpeechRecognition: live
    // transcription fully in-page, needs no server and no platform
    // quota, so voice input keeps working even while the platform usage
    // quota is rate-limited (the old path surfaced "briefly rate-limited"
    // errors exactly then). Falls back to the MediaRecorder + /api/asr
    // pipeline when the browser lacks the engine.
    const rec = createSpeechRecognizer();
    if (rec) {
      let finalText = "";
      let errorKind = "";
      let dispatching = false;
      try {
        rec.lang = "en-US";
        rec.continuous = false;
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        speechRec = rec;
        rec.onresult = (ev) => {
          let interim = "";
          const last = ev.resultIndex;
          for (let i = last; i < ev.results.length; i++) {
            const result = ev.results[i];
            const t = result[0]?.transcript ?? "";
            if (result.isFinal) finalText += t;
            else interim += t;
          }
          const heard = `${finalText} ${interim}`.trim();
          if (heard) set({ statusMessage: `Heard: ${heard.slice(0, 60)}` });
        };
        rec.onerror = (ev) => {
          errorKind = ev.error;
        };
        rec.onend = () => {
          const text = finalText.trim();
          const failed = errorKind;
          cleanupSpeechRecognizer();
          set({ isRecording: false, audioLevel: 0, recordingSecs: 0 });
          if (dispatching) return;
          dispatching = true;
          if (text) {
            set({ micPermission: "granted", statusMessage: "Transcription ready" });
            void get().sendText(text);
            return;
          }
          if (failed === "not-allowed" || failed === "service-not-allowed") {
            set({ micPermission: "denied", status: "idle", statusMessage: "Microphone blocked — allow mic access, then retry" });
            return;
          }
          if (failed === "network" || failed === "language-not-supported" || failed === "audio-capture") {
            // Chrome's built-in recognizer depends on a separate online speech
            // service. If it is unavailable, use our own recorder and server ASR.
            set({ status: "processing", statusMessage: "Browser speech unavailable — switching to server transcription" });
            void startRecorderPipeline(set, get);
            return;
          }
          set({ status: "idle", statusMessage: "No speech captured — hold the button and speak again" });
        };
        rec.start();
        set({ isRecording: true, status: "listening", statusMessage: "Listening", recordingSecs: 0, audioLevel: 0 });
        speechSecs = 0;
        recordTimer = window.setInterval(() => {
          speechSecs++;
          set({ recordingSecs: speechSecs });
          if (speechSecs >= 60 && speechRec) {
            const active = speechRec;
            cleanupSpeechRecognizer();
            set({ isRecording: false, audioLevel: 0 });
            try {
              active.stop(); // fires onend -> dispatches what was heard
            } catch {
              // already ended
            }
          }
        }, 1000);
        return;
      } catch {
        cleanupSpeechRecognizer();
        // fall through to the recorder pipeline
      }
    }

    await startRecorderPipeline(set, get);
  },

  async stopRecording() {
    // Browser speech engine: stop() ends the session and onend dispatches
    // whatever was heard so far.
    if (speechRec) {
      const active = speechRec;
      set({ isRecording: false, audioLevel: 0 });
      cleanupSpeechRecognizer();
      try {
        active.stop();
      } catch {
        // already ended
      }
      return;
    }
    if (!get().isRecording || !mediaRecorder) {
      cleanupRecorder();
      set({ isRecording: false, audioLevel: 0 });
      return;
    }
    set({ isRecording: false, audioLevel: 0, status: "processing", statusMessage: "Transcribing" });
    // Capture the recorder BEFORE cleanup — cleanupRecorder() nulls the
    // module variable, and calling .stop() on null used to throw, leaving
    // the UI stuck on "Transcribing" forever (the recording was never
    // processed). This was the voice-input bug.
    const recorder = mediaRecorder;
    cleanupRecorder();
    if (recorder.state === "recording") {
      recorder.stop(); // fires onstop -> blob -> /api/asr -> sendText
    }
  },

  async loadConversation(id) {
    set({ view: "dashboard", messages: [], status: "processing", statusMessage: "Loading session" });
    try {
      const res = await fetch(`/api/conversations/${id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Failed to load");
      set({
        conversationId: id,
        messages: data.messages,
        status: "idle",
        statusMessage: "Session loaded",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Load failed";
      set({ status: "error", statusMessage: `Error: ${message}` });
    }
  },

  startNewConversation() {
    if (chatAbort && !chatAbort.signal.aborted) chatAbort.abort();
    chatAbort = null;
    set({ messages: [], conversationId: null, status: "idle", statusMessage: "New session started" });
  },

  clearActiveConversation() {
    // Escape hatch: abort any in-flight chat request and unstick the UI.
    if (chatAbort && !chatAbort.signal.aborted) chatAbort.abort();
    chatAbort = null;
    set({ messages: [], status: "idle", statusMessage: "Conversation cleared" });
  },

  async refreshHealth() {
    set({ health: { ...get().health, status: "checking" } });
    try {
      const res = await fetch("/api/health");
      const data = await res.json();
      set({
        health: {
          status: data.status ?? "offline",
          services: data.services ?? {},
          checkedAt: data.checkedAt ?? null,
        },
      });
    } catch {
      set({ health: { status: "offline", services: {}, checkedAt: null } });
    }
  },

  async loadSettings() {
    try {
      const res = await fetch("/api/settings");
      const data = await res.json();
      if (res.ok) set({ settings: { ...DEFAULTS, ...data.settings }, settingsLoaded: true });
    } catch {
      set({ settingsLoaded: true });
    }
  },

  async saveSettings(values) {
    const next = { ...get().settings, ...values };
    set({ settings: next });
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: values }),
      });
      if (!res.ok) throw new Error("Save failed");
    } catch {
      // Non-fatal: keep optimistic local value
    }
  },
}));

/** Transcribe a finished recording and dispatch it as a user message. */
async function handleRecordedBlob(
  blob: Blob,
  set: (partial: Partial<JarvisState>) => void,
  get: () => JarvisState
) {
  if (blob.size < 2000) {
    // Effectively empty recording
    set({ status: "idle", statusMessage: "No speech captured" });
    return;
  }
  try {
    const { base64 } = await blobToWavBase64(blob);
    // Timeout: a hung transcription request must never leave the UI stuck
    // on "Transcribing" forever.
    const asrAbort = new AbortController();
    const asrTimeout = window.setTimeout(() => asrAbort.abort(), 60_000);
    let res: Response;
    try {
      res = await fetch("/api/asr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audio_base64: base64 }),
        signal: asrAbort.signal,
      });
    } finally {
      window.clearTimeout(asrTimeout);
    }
    const data = await res.json();
    if (!res.ok || !data.text) throw new Error(data?.error ?? "No speech detected");
    set({ status: "idle", statusMessage: "Transcription ready" });
    await get().sendText(data.text as string);
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === "AbortError";
    const raw = error instanceof Error ? error.message : "Transcription failed";
    const message = aborted
      ? "Transcription timed out — please try again"
      : /\b429\b|Too many requests/i.test(raw)
        ? "The voice service is briefly rate-limited (usage quota). It recovers on its own — please try again in a little while."
        : /\b401\b|X-Token/i.test(raw)
          ? "The platform was rotating its credentials. Please say that again."
          : raw;
    set({ status: "error", statusMessage: `Speech error: ${message}` });
    set({ messages: [...get().messages, { id: `e-${Date.now()}`, role: "system", content: `Speech recognition error: ${message}` }] });
  }
}
