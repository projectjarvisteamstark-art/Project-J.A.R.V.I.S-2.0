import { db } from "@/lib/db";
import fs from "node:fs/promises";
import path from "node:path";
import { Document, Packer, Paragraph, HeadingLevel, TextRun } from "docx";

/**
 * JARVIS external service integrations.
 *
 * Each service stores its credentials server-side in the Integration table
 * (or falls back to an environment variable). The client UI connects a
 * service via /api/integrations; JARVIS tools then call the real external
 * APIs through the client functions below.
 */

export interface IntegrationFieldSpec {
  key: string;
  label: string;
  placeholder?: string;
  secret: boolean;
  env?: string; // environment variable fallback
  hint?: string;
}

export interface ServiceSpec {
  service: string;
  name: string;
  tagline: string;
  docsUrl: string;
  fields: IntegrationFieldSpec[];
  tools: string[]; // tool names this integration enables
}

export const SERVICES: ServiceSpec[] = [
  {
    service: "whatsapp",
    name: "WhatsApp",
    tagline: "Send messages via WhatsApp Cloud API",
    docsUrl: "https://developers.facebook.com/docs/whatsapp/cloud-api/get-started",
    fields: [
      { key: "accessToken", label: "Permanent Access Token", placeholder: "EAAG...", secret: true, env: "WHATSAPP_ACCESS_TOKEN", hint: "From Meta App Dashboard → WhatsApp → API Setup" },
      { key: "phoneNumberId", label: "Phone Number ID", placeholder: "1234567890", secret: false, env: "WHATSAPP_PHONE_NUMBER_ID", hint: "From the same API Setup page" },
    ],
    tools: ["whatsapp_send"],
  },
  {
    service: "gmail",
    name: "Gmail",
    tagline: "Read and send email through your Google account",
    docsUrl: "https://developers.google.com/gmail/api/quickstart",
    fields: [
      { key: "accessToken", label: "OAuth 2.0 Access Token", placeholder: "ya29....", secret: true, env: "GOOGLE_ACCESS_TOKEN", hint: "Google Cloud → OAuth consent → generate token with gmail.send + gmail.readonly scope" },
    ],
    tools: ["gmail_list", "gmail_send"],
  },
  {
    service: "gdrive",
    name: "Google Drive",
    tagline: "Search your Drive files",
    docsUrl: "https://developers.google.com/drive/api/quickstart",
    fields: [
      { key: "accessToken", label: "OAuth 2.0 Access Token", placeholder: "ya29....", secret: true, env: "GOOGLE_ACCESS_TOKEN", hint: "Same Google token with drive.readonly scope" },
    ],
    tools: ["gdrive_search"],
  },
  {
    service: "gcalendar",
    name: "Google Calendar",
    tagline: "Read your agenda and create events",
    docsUrl: "https://developers.google.com/calendar/api/quickstart",
    fields: [
      { key: "accessToken", label: "OAuth 2.0 Access Token", placeholder: "ya29....", secret: true, env: "GOOGLE_ACCESS_TOKEN", hint: "Same Google token with calendar scope" },
    ],
    tools: ["calendar_events", "calendar_create_event"],
  },
  {
    service: "github",
    name: "GitHub",
    tagline: "Repos, notifications and issue creation",
    docsUrl: "https://github.com/settings/tokens",
    fields: [
      { key: "token", label: "Personal Access Token", placeholder: "ghp_... or github_pat_...", secret: true, env: "GITHUB_TOKEN" },
    ],
    tools: ["github_activity", "github_create_issue"],
  },
  {
    service: "chatgpt",
    name: "ChatGPT",
    tagline: "Consult OpenAI models as a second opinion",
    docsUrl: "https://platform.openai.com/api-keys",
    fields: [
      { key: "apiKey", label: "OpenAI API Key", placeholder: "sk-...", secret: true, env: "OPENAI_API_KEY" },
    ],
    tools: ["chatgpt_consult"],
  },
  {
    service: "gemini",
    name: "Gemini",
    tagline: "Consult Google Gemini models",
    docsUrl: "https://aistudio.google.com/apikey",
    fields: [
      { key: "apiKey", label: "Google AI API Key", placeholder: "AIza...", secret: true, env: "GEMINI_API_KEY" },
    ],
    tools: ["gemini_consult"],
  },
  {
    service: "word",
    name: "MS Word",
    tagline: "JARVIS drafts real .docx documents for download",
    docsUrl: "https://www.microsoft.com/microsoft-365/word",
    fields: [],
    tools: ["word_create_doc"],
  },
  {
    service: "vscode",
    name: "VS Code",
    tagline: "Open workspace files and folders in VS Code",
    docsUrl: "https://code.visualstudio.com/docs/editor/command-line",
    fields: [],
    tools: ["vscode_open"],
  },
];

export const SERVICE_IDS = SERVICES.map((s) => s.service);

export function getServiceSpec(service: string): ServiceSpec | undefined {
  return SERVICES.find((s) => s.service === service);
}

/**
 * Read a credential: DB first (if the integration row is connected), then
 * environment variable fallback. Values never leave the server.
 */
export async function getCredential(service: string, field: IntegrationFieldSpec): Promise<string | undefined> {
  try {
    const row = await db.integration.findUnique({ where: { service } });
    if (row?.connected) {
      const creds = JSON.parse(row.credentials || "{}") as Record<string, string>;
      const v = creds[field.key];
      if (v && v.trim()) return v.trim();
    }
  } catch {
    // fall through to env
  }
  const envVal = field.env ? process.env[field.env] : undefined;
  return envVal && envVal.trim() ? envVal.trim() : undefined;
}

/** True when every required credential for a service resolves. */
export async function isServiceConnected(service: string): Promise<boolean> {
  const spec = getServiceSpec(service);
  if (!spec) return false;
  if (spec.fields.length === 0) {
    // keyless integrations (Word, VS Code) are ready when the row exists
    try {
      const row = await db.integration.findUnique({ where: { service } });
      return Boolean(row?.connected);
    } catch {
      return false;
    }
  }
  for (const field of spec.fields) {
    if (!(await getCredential(service, field))) return false;
  }
  return true;
}

/** Public status for the client: never exposes credential values. */
export async function getServiceStatuses(): Promise<
  Array<{ service: string; name: string; tagline: string; docsUrl: string; connected: boolean; label: string | null; tools: string[] }>
> {
  const rows = await db.integration.findMany();
  const byService = new Map(rows.map((r) => [r.service, r]));
  const out = [];
  for (const spec of SERVICES) {
    const row = byService.get(spec.service);
    out.push({
      service: spec.service,
      name: spec.name,
      tagline: spec.tagline,
      docsUrl: spec.docsUrl,
      connected: Boolean(row?.connected) && (await isServiceConnected(spec.service)),
      label: row?.label ?? null,
      tools: spec.tools,
    });
  }
  return out;
}

async function requireCreds(service: string): Promise<Record<string, string>> {
  const spec = getServiceSpec(service);
  if (!spec) throw new Error(`Unknown service: ${service}`);
  const creds: Record<string, string> = {};
  const missing: string[] = [];
  for (const field of spec.fields) {
    const v = await getCredential(service, field);
    if (v) creds[field.key] = v;
    else missing.push(field.label);
  }
  if (missing.length > 0) {
    throw new Error(
      `${spec.name} is not linked. Open the Integrations view to connect it (missing: ${missing.join(", ")}).`
    );
  }
  return creds;
}

// ---------------------------------------------------------------------------
// WhatsApp Cloud API
// ---------------------------------------------------------------------------
export async function whatsappSend(to: string, body: string): Promise<unknown> {
  const creds = await requireCreds("whatsapp");
  // Cloud API requires the recipient as digits only — no "+", spaces or dashes.
  const recipient = to.replace(/\D/g, "");
  if (!recipient) throw new Error(`Invalid WhatsApp recipient "${to}" — use the full international number, digits only (e.g. 971501234567).`);
  const res = await fetch(`https://graph.facebook.com/v21.0/${creds.phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: recipient,
      type: "text",
      text: { body },
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = data.error as { message?: string } | undefined;
    throw new Error(`WhatsApp API error: ${err?.message ?? res.status}`);
  }
  return data;
}

// ---------------------------------------------------------------------------
// Gmail API
// ---------------------------------------------------------------------------
function googleHeaders(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

export async function gmailList(max = 10): Promise<unknown> {
  const creds = await requireCreds("gmail");
  const listRes = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${Math.min(50, Math.max(1, max))}`,
    { headers: googleHeaders(creds.accessToken) }
  );
  if (!listRes.ok) throw new Error(`Gmail API error ${listRes.status}`);
  const list = (await listRes.json()) as { messages?: Array<{ id: string; threadId: string }> };
  const messages: unknown[] = [];
  for (const m of (list.messages ?? []).slice(0, max)) {
    const msgRes = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`, {
      headers: googleHeaders(creds.accessToken),
    });
    if (!msgRes.ok) continue;
    const msg = (await msgRes.json()) as {
      id: string;
      snippet: string;
      labelIds?: string[];
      payload?: { headers?: Array<{ name: string; value: string }> };
    };
    const headers = msg.payload?.headers ?? [];
    const get = (n: string) => headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value ?? "";
    messages.push({
      id: msg.id,
      from: get("From"),
      subject: get("Subject"),
      date: get("Date"),
      snippet: msg.snippet,
      unread: (msg.labelIds ?? []).includes("UNREAD"),
    });
  }
  return { count: messages.length, messages };
}

export async function gmailSend(to: string, subject: string, body: string): Promise<unknown> {
  const creds = await requireCreds("gmail");
  const mime = [
    `To: ${to}`,
    "Content-Type: text/plain; charset=UTF-8",
    `Subject: ${subject}`,
    "",
    body,
  ].join("\r\n");
  const raw = Buffer.from(mime).toString("base64url");
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: googleHeaders(creds.accessToken),
    body: JSON.stringify({ raw }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(`Gmail send error ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
  return { sent: true, id: data.id };
}

// ---------------------------------------------------------------------------
// Google Drive
// ---------------------------------------------------------------------------
export async function gdriveSearch(query: string, max = 10): Promise<unknown> {
  const creds = await requireCreds("gdrive");
  const q = `name contains '${query.replace(/'/g, "\\'")}' and trashed = false`;
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&pageSize=${Math.min(50, Math.max(1, max))}&fields=files(id,name,mimeType,modifiedTime,size,webViewLink)`,
    { headers: googleHeaders(creds.accessToken) }
  );
  if (!res.ok) throw new Error(`Google Drive API error ${res.status}`);
  const data = (await res.json()) as { files?: unknown[] };
  return { query, count: (data.files ?? []).length, files: data.files ?? [] };
}

// ---------------------------------------------------------------------------
// Google Calendar
// ---------------------------------------------------------------------------
export async function calendarEvents(daysAhead = 3): Promise<unknown> {
  const creds = await requireCreds("gcalendar");
  const timeMin = new Date().toISOString();
  const timeMax = new Date(Date.now() + daysAhead * 86400_000).toISOString();
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&singleEvents=true&orderBy=startTime&maxResults=25`,
    { headers: googleHeaders(creds.accessToken) }
  );
  if (!res.ok) throw new Error(`Calendar API error ${res.status}`);
  const data = (await res.json()) as { items?: Array<Record<string, unknown>> };
  return {
    windowDays: daysAhead,
    count: (data.items ?? []).length,
    events: (data.items ?? []).map((e) => ({
      id: e.id,
      summary: e.summary,
      start: e.start,
      end: e.end,
      location: e.location ?? null,
      link: e.htmlLink ?? null,
    })),
  };
}

export async function calendarCreateEvent(summary: string, startIso: string, opts: { endIso?: string; description?: string; location?: string }): Promise<unknown> {
  const creds = await requireCreds("gcalendar");
  const body = {
    summary,
    description: opts.description,
    location: opts.location,
    start: { dateTime: startIso, timeZone: "UTC" },
    end: { dateTime: opts.endIso ?? new Date(new Date(startIso).getTime() + 3600_000).toISOString(), timeZone: "UTC" },
  };
  const res = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
    method: "POST",
    headers: googleHeaders(creds.accessToken),
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(`Calendar create error ${res.status}`);
  return { created: true, id: data.id, link: data.htmlLink };
}

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------
export async function githubActivity(): Promise<unknown> {
  const creds = await requireCreds("github");
  const headers = {
    Authorization: `Bearer ${creds.token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "jarvis-integration",
  };
  const [userRes, repoRes, notifRes] = await Promise.all([
    fetch("https://api.github.com/user", { headers }),
    fetch("https://api.github.com/user/repos?sort=pushed&per_page=10", { headers }),
    fetch("https://api.github.com/notifications?per_page=15", { headers }),
  ]);
  if (!userRes.ok) throw new Error(`GitHub API error ${userRes.status}`);
  const user = (await userRes.json()) as { login: string };
  const repos = repoRes.ok ? ((await repoRes.json()) as Array<Record<string, unknown>>) : [];
  const notifications = notifRes.ok ? ((await notifRes.json()) as Array<Record<string, unknown>>) : [];
  return {
    user: user.login,
    repos: repos.map((r) => ({ name: r.name, full_name: r.full_name, pushed_at: r.pushed_at, stars: r.stargazers_count, open_issues: r.open_issues_count, url: r.html_url })),
    notifications: notifications.map((n) => ({ subject: (n.subject as Record<string, unknown>)?.title, reason: n.reason, repo: (n.repository as Record<string, unknown>)?.full_name, updated: n.updated_at })),
  };
}

export async function githubCreateIssue(repo: string, title: string, body?: string): Promise<unknown> {
  const creds = await requireCreds("github");
  const res = await fetch(`https://api.github.com/repos/${repo.replace(/^\/+|\/+$/g, "")}/issues`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${creds.token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "jarvis-integration",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ title, body }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg = (data as { message?: string }).message;
    throw new Error(`GitHub issue error ${res.status}${msg ? `: ${msg}` : ""}`);
  }
  return { created: true, number: data.number, url: data.html_url };
}

// ---------------------------------------------------------------------------
// ChatGPT (OpenAI) — JARVIS consults OpenAI as a second opinion
// ---------------------------------------------------------------------------
export async function chatgptConsult(instruction: string): Promise<unknown> {
  const creds = await requireCreds("chatgpt");
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${creds.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: "You are ChatGPT being consulted by JARVIS, another AI assistant, on behalf of a shared user. Answer concisely and helpfully." },
        { role: "user", content: instruction },
      ],
      max_tokens: 700,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };
  if (!res.ok) throw new Error(`OpenAI error ${res.status}: ${data.error?.message ?? "unknown"}`);
  const answer = data.choices?.[0]?.message?.content?.trim();
  if (!answer) throw new Error("OpenAI returned an empty response");
  return { model: "gpt-4o-mini", answer };
}

// ---------------------------------------------------------------------------
// Gemini (Google AI)
// ---------------------------------------------------------------------------
export async function geminiConsult(instruction: string): Promise<unknown> {
  const creds = await requireCreds("gemini");
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${encodeURIComponent(creds.apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: "You are Gemini being consulted by JARVIS, another AI assistant, on behalf of a shared user. Answer concisely." }] },
        contents: [{ parts: [{ text: instruction }] }],
      }),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    error?: { message?: string };
  };
  if (!res.ok) throw new Error(`Gemini error ${res.status}: ${data.error?.message ?? "unknown"}`);
  const answer = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim();
  if (!answer) throw new Error("Gemini returned an empty response");
  return { model: "gemini-1.5-flash", answer };
}

// ---------------------------------------------------------------------------
// MS Word — generate a real .docx and expose a download URL
// ---------------------------------------------------------------------------
export async function wordCreateDoc(title: string, body: string): Promise<unknown> {
  await requireCreds("word").catch(() => {
    /* word is keyless; only the connected flag is needed */
  });
  const paragraphs = body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .flatMap((block) => {
      const lines = block.split("\n");
      const first = lines[0].replace(/^#+\s*/, "");
      const isHeading = /^#+\s/.test(lines[0]) || lines.length === 1;
      return lines.map((line, i) =>
        new Paragraph({
          ...(i === 0 && isHeading && lines.length === 1 ? { heading: HeadingLevel.HEADING_2 } : {}),
          children: [new TextRun({ text: line, size: 22, font: "Calibri" })],
        })
      );
    });

  const doc = new Document({
    styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
    sections: [
      {
        children: [
          new Paragraph({
            heading: HeadingLevel.TITLE,
            children: [new TextRun({ text: title, bold: true })],
          }),
          ...paragraphs,
        ],
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  const dir = path.join(process.cwd(), "public", "docs");
  await fs.mkdir(dir, { recursive: true });
  const safeName = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "document"}-${Date.now()}.docx`;
  await fs.writeFile(path.join(dir, safeName), buffer);

  return {
    created: true,
    fileName: safeName,
    downloadUrl: `/docs/${safeName}`,
    sizeBytes: buffer.length,
    note: "The document is saved and downloadable from the returned URL.",
  };
}

// ---------------------------------------------------------------------------
// VS Code — deep links into the editor
// ---------------------------------------------------------------------------
export async function vscodeOpen(target: string, kind: "file" | "folder" | "repo"): Promise<unknown> {
  await requireCreds("vscode").catch(() => {
    /* vscode is keyless; only the connected flag is needed */
  });
  let url: string;
  if (kind === "repo") {
    // Open a GitHub repo in vscode.dev (VS Code for the Web)
    const repo = target.replace(/\.git$/, "").replace(/^https?:\/\/github\.com\//i, "");
    url = `https://vscode.dev/github.com/${repo}`;
  } else {
    url = `vscode://file/${target.replace(/^file:\/\//, "")}`;
  }
  return {
    opened: true,
    kind,
    target,
    url,
    note:
      kind === "repo"
        ? "The vscode.dev link opens the repository in VS Code for the Web. Present the URL to the user."
        : "The vscode:// link opens the file/folder in the locally installed VS Code when clicked. Present the URL to the user.",
  };
}

// ---------------------------------------------------------------------------
// Connection test used by the API route when a service is linked
// ---------------------------------------------------------------------------
export async function testService(service: string): Promise<void> {
  switch (service) {
    case "whatsapp": {
      const creds = await requireCreds("whatsapp");
      // Fail fast with actionable messages for the two most common
      // copy-paste mistakes before hitting the Graph API.
      if (!/^\d{10,20}$/.test(creds.phoneNumberId)) {
        throw new Error(
          'The Phone Number ID looks invalid — it must be the numeric ID from Meta App Dashboard → WhatsApp → API Setup (e.g. "123456789012345"). You may have pasted the phone number itself or a truncated value.'
        );
      }
      if (creds.accessToken.length < 40) {
        throw new Error(
          "The access token looks truncated — a real Meta permanent token is a long string starting with EAAG. Copy the whole token from Meta App Dashboard → WhatsApp → API Setup (or Business Settings → System users)."
        );
      }
      const res = await fetch(`https://graph.facebook.com/v21.0/${creds.phoneNumberId}?fields=display_phone_number`, {
        headers: { Authorization: `Bearer ${creds.accessToken}` },
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: { code?: number; message?: string } };
        if (data.error?.code === 190) {
          throw new Error(
            "WhatsApp rejected the access token (code 190: invalid or expired). Generate a fresh permanent token in Meta Business Settings → Users → System users with whatsapp_business_messaging and whatsapp_business_management permissions, then reconnect."
          );
        }
        throw new Error(`WhatsApp verification failed (${res.status})${data.error?.message ? ` — ${data.error.message}` : ""}`);
      }
      break;
    }
    case "gmail":
    case "gdrive":
    case "gcalendar": {
      const creds = await requireCreds(service);
      const url =
        service === "gmail"
          ? "https://gmail.googleapis.com/gmail/v1/users/me/profile"
          : service === "gdrive"
            ? "https://www.googleapis.com/drive/v3/about?fields=user"
            : "https://www.googleapis.com/calendar/v3/calendars/primary";
      const res = await fetch(url, { headers: googleHeaders(creds.accessToken) });
      if (!res.ok) throw new Error(`Google verification failed (${res.status}) — token may be expired or missing scope`);
      break;
    }
    case "github": {
      const creds = await requireCreds("github");
      const res = await fetch("https://api.github.com/user", {
        headers: { Authorization: `Bearer ${creds.token}`, "User-Agent": "jarvis-integration" },
      });
      if (!res.ok) throw new Error(`GitHub verification failed (${res.status})`);
      break;
    }
    case "chatgpt": {
      const creds = await requireCreds("chatgpt");
      const res = await fetch("https://api.openai.com/v1/models?limit=1", {
        headers: { Authorization: `Bearer ${creds.apiKey}` },
      });
      if (!res.ok) throw new Error(`OpenAI verification failed (${res.status})`);
      break;
    }
    case "gemini": {
      const creds = await requireCreds("gemini");
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${encodeURIComponent(creds.apiKey)}`);
      if (!res.ok) throw new Error(`Gemini verification failed (${res.status})`);
      break;
    }
    case "word":
    case "vscode":
      // keyless integrations — nothing to verify remotely
      break;
    default:
      throw new Error(`Unknown service: ${service}`);
  }
}
