/**
 * In-memory passive health signals, shared across API routes.
 *
 * Every periodic /api/health probe burns real platform quota (one LLM
 * completion + one web-search call each time), even while the app sits
 * idle. When the platform quota is exhausted (429 "Too many requests"),
 * those background probes are pure waste and can deepen the rate-limit
 * window. Routes that already make real platform calls (chat, ASR, TTS,
 * web search) therefore report their outcome here, and /api/health uses
 * these fresh passive signals instead of firing its own probe calls.
 */

export type SignalKind = "ai" | "web";

export interface SignalSample {
  at: number;
  ok: boolean;
  rateLimited: boolean;
  via: string;
}

/** Module-scope store (one per server runtime — routes share it). */
const samples: Partial<Record<SignalKind, SignalSample>> = {};

const RATE_LIMIT_RE = /\b429\b|too many requests/i;

/** True when an error is a platform rate-limit (usage quota) failure. */
export function isRateLimitError(error: unknown): boolean {
  return error instanceof Error && RATE_LIMIT_RE.test(error.message);
}

/**
 * Record the outcome of a real platform call.
 * `error` should be provided when ok=false so rate-limit state is captured.
 */
export function reportSignal(kind: SignalKind, ok: boolean, via: string, error?: unknown): void {
  try {
    samples[kind] = {
      at: Date.now(),
      ok,
      rateLimited: !ok && isRateLimitError(error),
      via,
    };
  } catch {
    // never let telemetry break a request
  }
}

/** Latest recorded sample for a kind (null if none). */
export function latestSignal(kind: SignalKind): SignalSample | null {
  return samples[kind] ?? null;
}
