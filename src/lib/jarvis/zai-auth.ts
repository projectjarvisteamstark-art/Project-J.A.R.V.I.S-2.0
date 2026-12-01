import ZAI from "z-ai-web-dev-sdk";

/**
 * Shared resilience for Z.ai SDK calls against transient auth failures.
 *
 * The platform rotates the auth token in the .z-ai-config file that
 * `ZAI.create()` reads on every call. The server can expire the old
 * token BEFORE the file is rewritten, leaving a window (observed to
 * exceed 17s) in which every request fails with 401 / "missing
 * X-Token header" even though the on-disk token is unchanged. Since
 * the client re-reads the file on each creation, recovery = recreate
 * the client and keep retrying across the window. When the file does
 * finally change, the very next poll notices it and retries at once.
 */

const AUTH_FAILURE = /\b401\b|X-Token/i;

function isTransientAuthFailure(error: unknown): boolean {
  return error instanceof Error && AUTH_FAILURE.test(error.message);
}

type ZaiClient = Awaited<ReturnType<typeof ZAI.create>>;

/** Read the token the SDK would use right now (poll helper). */
async function currentToken(): Promise<string | null> {
  try {
    const zai = await ZAI.create();
    return (zai as unknown as { config?: { token?: string } }).config?.token ?? null;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Retry delay ladders, sized to the caller's client-side timeout:
 * - CHAT: the SSE stream heartbeats every 10s and the client aborts at
 *   150s, so a long invisible wait is safe there.
 * - VOICE: /api/asr is aborted by the browser at 60s, so stay under ~45s.
 * - QUICK: informational probes (health checks, summaries) — fail fast.
 */
export const AUTH_DELAYS_CHAT = [1000, 3000, 7000, 15000, 25000, 40000];
export const AUTH_DELAYS_VOICE = [1000, 3000, 7000, 13000, 20000];
export const AUTH_DELAYS_QUICK = [400, 1200];

/**
 * Run `fn(zai)` with refresh-aware retry on transient auth failures.
 *
 * On a 401-class failure we poll every 400ms for the config token to
 * change (the platform landing a fresh token), but retry after the full
 * backoff regardless — the outage window can outlive any single delay.
 */
export async function withZaiAuthRetry<T>(
  fn: (zai: ZaiClient) => Promise<T>,
  delays: number[] = AUTH_DELAYS_VOICE
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    const zai = await ZAI.create();
    const failedToken = (zai as unknown as { config?: { token?: string } }).config?.token ?? null;
    try {
      return await fn(zai);
    } catch (error) {
      if (!isTransientAuthFailure(error)) throw error;
      lastError = error;
      if (attempt === delays.length) break;
      const deadline = Date.now() + delays[attempt];
      while (Date.now() < deadline) {
        await sleep(400);
        const tokenNow = await currentToken();
        if (tokenNow && tokenNow !== failedToken) break; // fresh token landed
      }
    }
  }
  throw lastError;
}

/** True when an error is the transient-auth kind (for callers that map
 *  exhausted retries to a friendly message). */
export function isTransientAuthError(error: unknown): boolean {
  return isTransientAuthFailure(error);
}
