import { AUTH_DELAYS_QUICK, AUTH_DELAYS_VOICE, withZaiAuthRetry } from "./zai-auth";
import { reportSignal } from "./health-signal";

/**
 * Real web-search integration backed by the built-in search + page-reader
 * functions of the Z.ai SDK (server-side only). No separate API key is
 * required — the SDK provider is configured on this deployment.
 */

export interface WebSearchHit {
  url: string;
  name: string;
  snippet: string;
  host_name: string;
  rank: number;
  date: string;
  favicon: string;
}

const MAX_RESULTS = 8;
const SNIPPET_CHARS = 600;

/** Run a web search through the SDK search function (with auth-rotation retry). */
export async function webSearch(
  query: string,
  num?: number,
  recencyDays?: number
): Promise<WebSearchHit[]> {
  const count = Math.max(1, Math.min(MAX_RESULTS, Math.round(num ?? 6)));
  const args: { query: string; num: number; recency_days?: number } = { query, num: count };
  if (recencyDays && recencyDays > 0) args.recency_days = Math.min(365, Math.round(recencyDays));

  try {
    const results = await withZaiAuthRetry(
      (zai) => zai.functions.invoke("web_search", args),
      AUTH_DELAYS_VOICE
    );
    reportSignal("web", true, "search");
    return (Array.isArray(results) ? results : []).slice(0, count);
  } catch (error) {
    reportSignal("web", false, "search", error);
    throw error;
  }
}

/** Minimal HTML -> text extraction for page-reader output. */
function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|br)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

export interface ReadPageResult {
  url: string;
  title: string;
  publishedTime?: string;
  text: string;
  truncated: boolean;
}

/** Fetch and extract the readable text of a web page via the SDK page reader
 *  (with auth-rotation retry). */
export async function readPage(url: string): Promise<ReadPageResult> {
  const page = await withZaiAuthRetry(
    (zai) => zai.functions.invoke("page_reader", { url }),
    AUTH_DELAYS_VOICE
  );
  const data = page?.data;
  if (!data || typeof data.html !== "string") {
    throw new Error("Page reader returned no content");
  }
  const text = htmlToText(data.html).slice(0, SNIPPET_CHARS * 10);
  return {
    url: data.url ?? url,
    title: data.title ?? url,
    ...(data.publishedTime ? { publishedTime: data.publishedTime } : {}),
    text: text.slice(0, 6000),
    truncated: text.length > 6000,
  };
}

/** Lightweight probe used by /api/health to verify the search integration
 *  end to end. Uses the short retry ladder: a health check must fail fast,
 *  not ride out a full rotation window. */
export async function probeWebSearch(): Promise<WebSearchHit[]> {
  const results = await withZaiAuthRetry(
    (zai) => zai.functions.invoke("web_search", { query: "hello world", num: 1 }),
    AUTH_DELAYS_QUICK
  );
  return Array.isArray(results) ? results.slice(0, 1) : [];
}
