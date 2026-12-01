import { reportSignal } from "./health-signal";

/** Tavily-backed search and extraction for cloud/serverless deployments. */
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
const TAVILY_URL = "https://api.tavily.com";

function getApiKey(): string {
  const key = process.env.TAVILY_API_KEY;
  if (!key) throw new Error("Web search is not configured. Add TAVILY_API_KEY to the deployment environment.");
  return key;
}

export async function webSearch(query: string, num?: number, recencyDays?: number): Promise<WebSearchHit[]> {
  const count = Math.max(1, Math.min(MAX_RESULTS, Math.round(num ?? 6)));
  try {
    const response = await fetch(`${TAVILY_URL}/search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${getApiKey()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        query,
        max_results: count,
        search_depth: "basic",
        include_answer: false,
        ...(recencyDays && recencyDays > 0 ? { time_range: recencyDays <= 1 ? "day" : recencyDays <= 7 ? "week" : recencyDays <= 30 ? "month" : "year" } : {}),
      }),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`Tavily search failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
    const data = await response.json() as { results?: Array<{ url?: string; title?: string; content?: string; score?: number; published_date?: string }> };
    const hits = (data.results ?? []).slice(0, count).map((item, index) => {
      const url = item.url ?? "";
      let host = "";
      try { host = new URL(url).hostname; } catch { host = ""; }
      return {
        url,
        name: item.title ?? url,
        snippet: (item.content ?? "").slice(0, 600),
        host_name: host,
        rank: index + 1,
        date: item.published_date ?? "",
        favicon: host ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}` : "",
      };
    }).filter((hit) => hit.url);
    reportSignal("web", true, "search");
    return hits;
  } catch (error) {
    reportSignal("web", false, "search", error);
    throw error;
  }
}

export interface ReadPageResult {
  url: string;
  title: string;
  publishedTime?: string;
  text: string;
  truncated: boolean;
}

export async function readPage(url: string): Promise<ReadPageResult> {
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error("A valid page URL is required"); }
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Only HTTP and HTTPS pages can be read");
  if (["localhost", "127.0.0.1", "::1"].includes(parsed.hostname) || parsed.hostname.endsWith(".local")) {
    throw new Error("Local network addresses cannot be read");
  }

  const response = await fetch(`${TAVILY_URL}/extract`, {
    method: "POST",
    headers: { Authorization: `Bearer ${getApiKey()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ urls: [parsed.toString()], extract_depth: "basic", format: "markdown" }),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Tavily extraction failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  const data = await response.json() as { results?: Array<{ url?: string; raw_content?: string; title?: string }> };
  const page = data.results?.[0];
  if (!page?.raw_content) throw new Error("The page reader returned no extractable content");
  const content = page.raw_content.slice(0, 6000);
  return { url: page.url ?? parsed.toString(), title: page.title ?? parsed.hostname, text: content, truncated: page.raw_content.length > 6000 };
}

export async function probeWebSearch(): Promise<WebSearchHit[]> {
  return webSearch("JARVIS AI assistant", 1);
}
