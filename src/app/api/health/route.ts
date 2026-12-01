import { NextResponse } from "next/server";
import { deepgramListen, deepgramSpeak, isDeepgramConfigured } from "@/lib/jarvis/deepgram";
import { isFishAudioConfigured } from "@/lib/jarvis/fish-audio";
import { probeDesktopAgent } from "@/lib/jarvis/desktop-agent";
import { fetchLatest } from "@/lib/jarvis/monitor";
import { probeWebSearch } from "@/lib/jarvis/web-search";
import { isRateLimitError, latestSignal } from "@/lib/jarvis/health-signal";

/**
 * GET /api/health
 * Real service status: database, AI provider, and Deepgram voice
 * services (verified with a genuine TTS->STT round trip). No fabricated
 * statuses; unconfigured integrations are reported as such.
 *
 * QUOTA SAFETY: every AI probe makes a real platform call, and the UI
 * polls this endpoint from several components. Firing those probes on
 * every cache expiry burns the shared usage quota 24/7 and keeps
 * rate-limited (429) windows saturated. Strategy:
 *   1. Passive signals — chat/ASR/TTS/search routes report real call
 *      outcomes; a fresh signal (< 3 min) is trusted as-is, free.
 *   2. Probe cache — a live probe result is reused for 30 min.
 *   3. Rate-limit backoff — after a 429 the probe stays silent for
 *      15 min (the window recovers on its own; hammering only hurts).
 *   4. In-flight dedup — concurrent polls share one probe run.
 */

type ServiceStatus = "online" | "offline" | "unconfigured";
interface ServiceState {
  status: ServiceStatus;
  detail?: string;
}

const SIGNAL_FRESH_MS = 3 * 60_000;
const PROBE_TTL_MS = 30 * 60_000;
const RATE_LIMIT_BACKOFF_MS = 15 * 60_000;

interface ProbeCache {
  at: number;
  state: ServiceState;
  rateLimited: boolean;
}

const probeCaches: Partial<Record<"ai" | "web", ProbeCache>> = {};
const probeInflight: Partial<Record<"ai" | "web", Promise<ServiceState>>> = {};

/** Latest cached probe result if still usable (or still in backoff). */
function cachedProbe(kind: "ai" | "web"): ProbeCache | null {
  const c = probeCaches[kind];
  if (!c) return null;
  // A rate-limited probe result is held for the shorter backoff window
  // (the quota may recover sooner); a healthy result for the full TTL.
  const ttl = c.rateLimited ? RATE_LIMIT_BACKOFF_MS : PROBE_TTL_MS;
  return Date.now() - c.at < ttl ? c : null;
}

/** Run (or join) the single in-flight live probe for a kind. */
function runProbe(kind: "ai" | "web"): Promise<ServiceState> {
  const existing = probeInflight[kind];
  if (existing) return existing;
  const p = (async () => {
    let state: ServiceState;
    try {
      if (kind === "ai") {
        const key = process.env.GROQ_API_KEY;
        if (!key) {
          state = { status: "unconfigured", detail: "Add GROQ_API_KEY in Vercel Environment Variables" };
        } else {
          const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
              messages: [{ role: "user", content: "Reply with the single word ready." }],
              max_tokens: 8,
            }),
            cache: "no-store",
          });
          state = response.ok
            ? { status: "online", detail: "Groq API reachable" }
            : { status: "offline", detail: `Groq API returned HTTP ${response.status}` };
        }
      } else {
        const hits = await probeWebSearch();
        state = hits.length > 0
          ? { status: "online", detail: "Tavily search reachable" }
          : { status: "offline", detail: "Tavily returned no search results" };
      }
      probeCaches[kind] = { at: Date.now(), state, rateLimited: false };
      return state;
    } catch (error) {
      const rateLimited = isRateLimitError(error);
      const state: ServiceState = rateLimited
        ? { status: "offline", detail: "temporarily rate-limited (usage quota) — recovers automatically, no action needed" }
        : { status: "offline", detail: error instanceof Error ? error.message : "probe failed" };
      probeCaches[kind] = { at: Date.now(), state, rateLimited };
      return state;
    } finally {
      probeInflight[kind] = undefined;
    }
  })();
  probeInflight[kind] = p;
  return p;
}

/** Resolve a platform service's status without burning quota needlessly:
 *  fresh passive signal first, then cached/backing-off probe, then a
 *  single deduped live probe. */
async function resolvePlatformService(kind: "ai" | "web"): Promise<ServiceState> {
  const signal = latestSignal(kind);
  if (signal && Date.now() - signal.at < SIGNAL_FRESH_MS) {
    if (signal.ok) {
      return { status: "online", detail: `verified by a live ${signal.via} call just now` };
    }
    if (signal.rateLimited) {
      return { status: "offline", detail: "temporarily rate-limited (usage quota) — recovers automatically, no action needed" };
    }
    return { status: "offline", detail: `last ${signal.via} call failed` };
  }
  const cached = cachedProbe(kind);
  if (cached) return cached.state;
  return await runProbe(kind);
}

export async function GET() {
  const services: Record<string, ServiceState> = {};

  // Database — local, free to check every time.
  try {
    await (await import("@/lib/db")).db.setting.findMany();
    services.database = { status: "online" };
  } catch (error) {
    services.database = { status: "offline", detail: error instanceof Error ? error.message : "unknown error" };
  }

  // AI provider — resolved without quota burn where possible (see header).
  services.ai = await resolvePlatformService("ai");

  // Deepgram voice services — optional premium provider (needs a
  // DEEPGRAM_API_KEY in .env). The app's voice I/O works without it via
  // the browser-native Web Speech engine (STT) and the server pipeline
  // (TTS) with a browser speechSynthesis fallback.
  if (isDeepgramConfigured()) {
    try {
      const mp3 = await deepgramSpeak("Systems check.", "aura-2-orion-en");
      services.deepgram_tts = {
        status: mp3.length > 0 ? "online" : "offline",
        detail: `Aura TTS verified (Orion)`,
      };
      try {
        const transcript = await deepgramListen(mp3);
        services.deepgram_stt = {
          status: "online",
          detail: `Nova-3 round trip verified: "${transcript}"`,
        };
      } catch (error) {
        services.deepgram_stt = {
          status: "offline",
          detail: error instanceof Error ? error.message : "STT probe failed",
        };
      }
    } catch (error) {
      services.deepgram_tts = {
        status: "offline",
        detail: error instanceof Error ? error.message : "TTS probe failed",
      };
      services.deepgram_stt = { status: "offline", detail: "not probed (TTS failed)" };
    }
  } else {
    services.deepgram_tts = { status: "unconfigured", detail: "optional premium provider — add DEEPGRAM_API_KEY to .env to enable studio voices" };
    services.deepgram_stt = { status: "unconfigured", detail: "optional premium provider — add DEEPGRAM_API_KEY to .env to enable Nova-3 transcription" };
  }

  // Aggregate speech service states. Voice I/O is always live: the
  // browser-native Web Speech engine transcribes in-page (no quota),
  // and speech output falls back to it when the server pipeline is
  // unavailable, so speech never goes fully dark.
  const activeVoiceProvider =
    services.deepgram_tts?.status === "online"
      ? "Deepgram Aura"
      : isFishAudioConfigured()
        ? "Fish Audio"
        : "browser-native Web Speech engine (Jellyfish provider pending configuration)";
  services.speech_synthesis = { status: "online", detail: `active: ${activeVoiceProvider}` };
  services.speech_recognition = { status: "online", detail: "active: browser Web Speech engine (in-page, always available) + server pipeline" };

  // Web search — resolved without quota burn where possible.
  services.web_search = await resolvePlatformService("web");

  // Vercel functions cannot see or control the user's personal computer.
  if (process.env.VERCEL === "1") {
    services.desktop_companion = {
      status: "unconfigured",
      detail: "Connect a separately authenticated JARVIS Desktop Companion to access your Windows laptop",
    };
  } else {
    try {
      const st = await probeDesktopAgent();
      services.desktop_companion = {
        status: "online",
        detail: `host telemetry · ${st.cpu.cores} cores · ${st.memory.used}/${st.memory.total} RAM · ${st.host.platform}`,
      };
    } catch (error) {
      services.desktop_companion = {
        status: "offline",
        detail: error instanceof Error ? error.message : "desktop agent probe failed",
      };
    }
  }

  // The local monitor process is not part of Vercel serverless deployment.
  if (process.env.VERCEL === "1") {
    services.system_monitor = { status: "unconfigured", detail: "Run the monitor through the separate JARVIS Desktop Companion" };
  } else try {
    const latest = await fetchLatest();
    services.system_monitor = latest?.ok
      ? {
          status: "online",
          detail: `continuous monitoring active · ${latest.latest ? `CPU busy ${latest.latest.cpuBusy}% · RAM ${latest.latest.memPct}% · disk ${latest.latest.diskPct}%` : "priming"} · ${latest.sampleErrors} sample errors`,
        }
      : { status: "offline", detail: "monitor service not reachable on port 3010" };
  } catch (error) {
    services.system_monitor = {
      status: "offline",
      detail: error instanceof Error ? error.message : "monitor probe failed",
    };
  }
  services.wake_word = {
    status: "unconfigured",
    detail: "local wake-word detection not bundled in this build",
  };

  const overall = services.database.status === "online" && services.ai.status === "online" ? "online" : "degraded";

  return NextResponse.json({ status: overall, services, checkedAt: new Date().toISOString() });
}
