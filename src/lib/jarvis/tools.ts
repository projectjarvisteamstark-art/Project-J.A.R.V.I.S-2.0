import { db } from "@/lib/db";
import type { ToolDefinition, ToolInvocation } from "./types";
import { webSearch, readPage } from "./web-search";
import {
  desktopStatus,
  desktopListFiles,
  desktopReadFile,
  desktopCommand,
  desktopExec,
} from "./desktop-agent";
import {
  getMonitorSnapshot,
  fetchProcesses,
  fetchLatest,
  syncAlertsFromMonitor,
  getMissedItems,
  listAlerts,
} from "./monitor";
import {
  whatsappSend,
  gmailList,
  gmailSend,
  gdriveSearch,
  calendarEvents,
  calendarCreateEvent,
  githubActivity,
  githubCreateIssue,
  chatgptConsult,
  geminiConsult,
  wordCreateDoc,
  vscodeOpen,
} from "./integrations";

/**
 * Safe arithmetic evaluator. Only digits, operators, parentheses and
 * decimal points are allowed — no identifiers, no access to globals.
 */
export function calculateExpression(expr: string): number {
  const sanitized = expr.replace(/\s+/g, "");
  if (!/^[0-9+\-*/().%^]+$/.test(sanitized)) {
    throw new Error("Expression contains disallowed characters");
  }
  const jsExpr = sanitized.replace(/\^/g, "**");
  const fn = new Function(`"use strict"; return (${jsExpr});`);
  const value = fn();
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("Expression did not evaluate to a finite number");
  }
  return value;
}

function assertDesktopAgentAvailable(): void {
  if (process.env.VERCEL === "1") {
    throw new Error("Desktop control is not available inside Vercel serverless functions. Connect an authenticated JARVIS Desktop Companion running on your own computer.");
  }
}

function asString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}

function asIsoDate(v: unknown): Date | undefined {
  if (typeof v !== "string" || !v.trim()) return undefined;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return undefined;
  return d;
}

/**
 * The JARVIS tool registry. Every tool has a name, description, JSON
 * parameter schema, a permission tier, an execution handler and is
 * audit-logged. Tools with "high" permission require an explicit
 * server-side env flag to run.
 */
export const TOOLS: ToolDefinition[] = [
  {
    name: "create_task",
    description:
      "Create a task or reminder for the user. Use whenever the user asks to be reminded of something or to plan an item. Times are ISO 8601 strings; resolve relative times (e.g. 'tomorrow 9 AM') against the current time given in the system prompt.",
    permission: "low",
    parameters: {
      title: { type: "string", description: "Short task title", required: true },
      detail: { type: "string", description: "Optional extra detail" },
      dueAt: { type: "string", description: "Optional ISO 8601 due date/time" },
    },
    run: async (args) => {
      const task = await db.task.create({
        data: {
          title: asString(args.title) ?? "Untitled task",
          detail: asString(args.detail),
          dueAt: asIsoDate(args.dueAt),
        },
      });
      return { created: true, task };
    },
  },
  {
    name: "list_tasks",
    description:
      "List the user's tasks/reminders. Optionally filter for only pending or only completed tasks.",
    permission: "low",
    parameters: {
      filter: { type: "string", description: "'all' (default), 'pending', or 'completed'" },
    },
    run: async (args) => {
      const filter = asString(args.filter) ?? "all";
      const where =
        filter === "pending" ? { completed: false } : filter === "completed" ? { completed: true } : {};
      const tasks = await db.task.findMany({ where, orderBy: [{ completed: "asc" }, { dueAt: "asc" }, { createdAt: "desc" }] });
      return { filter, count: tasks.length, tasks };
    },
  },
  {
    name: "complete_task",
    description: "Mark a task as completed by its id.",
    permission: "medium",
    parameters: {
      id: { type: "string", description: "Task id from list_tasks", required: true },
    },
    run: async (args) => {
      const id = asString(args.id);
      if (!id) throw new Error("Missing task id");
      const task = await db.task.update({ where: { id }, data: { completed: true, completedAt: new Date() } });
      return { completed: true, task };
    },
  },
  {
    name: "create_note",
    description:
      "Create a persistent note for the user (a piece of information they want stored, e.g. a list, a draft, research findings).",
    permission: "low",
    parameters: {
      title: { type: "string", description: "Note title", required: true },
      content: { type: "string", description: "Note body", required: true },
    },
    run: async (args) => {
      const note = await db.note.create({
        data: { title: asString(args.title) ?? "Untitled note", content: asString(args.content) ?? "" },
      });
      return { created: true, note };
    },
  },
  {
    name: "list_notes",
    description: "List the user's saved notes.",
    permission: "low",
    parameters: {},
    run: async () => {
      const notes = await db.note.findMany({ orderBy: { updatedAt: "desc" } });
      return { count: notes.length, notes };
    },
  },
  {
    name: "remember",
    description:
      "Store a piece of information in long-term memory. Use ONLY when the user explicitly asks you to remember something (e.g. 'remember that ...', 'keep in mind that ...'). Never store information silently.",
    permission: "medium",
    parameters: {
      content: { type: "string", description: "The fact to remember", required: true },
      category: { type: "string", description: "'general' | 'preference' | 'project' | 'person' | 'task-context'" },
      importance: { type: "number", description: "1 (low) to 5 (critical), default 3" },
    },
    run: async (args) => {
      const memory = await db.memory.create({
        data: {
          content: asString(args.content) ?? "",
          category: asString(args.category) ?? "general",
          importance: typeof args.importance === "number" ? Math.min(5, Math.max(1, Math.round(args.importance))) : 3,
          source: "jarvis",
        },
      });
      return { stored: true, memory };
    },
  },
  {
    name: "recall_memories",
    description:
      "Retrieve stored long-term memories, optionally filtered by category or a search query. Use when the user references something they told you to remember, or when personal context would improve your answer.",
    permission: "low",
    parameters: {
      query: { type: "string", description: "Optional search term" },
      category: { type: "string", description: "Optional category filter" },
    },
    run: async (args) => {
      const query = asString(args.query);
      const category = asString(args.category);
      const memories = await db.memory.findMany({
        where: {
          ...(category ? { category } : {}),
        },
        orderBy: [{ importance: "desc" }, { updatedAt: "desc" }],
      });
      const filtered = query
        ? memories.filter((m) => m.content.toLowerCase().includes(query.toLowerCase()))
        : memories;
      return { count: filtered.length, memories: filtered.slice(0, 20) };
    },
  },
  {
    name: "forget_memory",
    description:
      "Delete a long-term memory by id. Only use when the user explicitly asks to forget/remove something they previously asked you to remember.",
    permission: "high",
    parameters: {
      id: { type: "string", description: "Memory id from recall_memories", required: true },
    },
    run: async (args) => {
      const id = asString(args.id);
      if (!id) throw new Error("Missing memory id");
      await db.memory.delete({ where: { id } });
      return { deleted: true, id };
    },
  },
  {
    name: "get_time",
    description: "Get the current date and time in the user's timezone. Use for any time-sensitive reasoning.",
    permission: "low",
    parameters: {},
    run: async () => {
      const now = new Date();
      let tz = "Asia/Dubai";
      try {
        const setting = await db.setting.findUnique({ where: { key: "timezone" } });
        if (setting?.value) tz = setting.value;
      } catch {
        // fall back to default timezone
      }
      return {
        iso: now.toISOString(),
        local: new Intl.DateTimeFormat("en-GB", { timeZone: tz, dateStyle: "full", timeStyle: "long" }).format(now),
        timezone: tz,
      };
    },
  },
  {
    name: "web_search",
    description:
      "Search the live web for current information (news, facts, prices, anything recent or unknown to you). Returns ranked results with title, URL, snippet and date. Use it BEFORE answering any question about current events, or when your own knowledge may be outdated. Combine with read_page for depth.",
    permission: "low",
    parameters: {
      query: { type: "string", description: "The search query", required: true },
      num: { type: "number", description: "Number of results (1-8, default 6)" },
      recency_days: { type: "number", description: "Optional: only results newer than this many days" },
    },
    run: async (args) => {
      const query = asString(args.query);
      if (!query) throw new Error("Missing search query");
      const num = typeof args.num === "number" ? args.num : undefined;
      const recency = typeof args.recency_days === "number" ? args.recency_days : undefined;
      const hits = await webSearch(query, num, recency);
      return {
        query,
        count: hits.length,
        results: hits.map((h) => ({
          title: h.name,
          url: h.url,
          snippet: h.snippet,
          host: h.host_name,
          date: h.date,
          rank: h.rank,
        })),
      };
    },
  },
  {
    name: "read_page",
    description:
      "Fetch a web page by URL and extract its readable text (title, published time, content). Use after web_search when you need the full content of a promising result, or when the user gives you a specific URL to read.",
    permission: "low",
    parameters: {
      url: { type: "string", description: "The absolute URL to read", required: true },
    },
    run: async (args) => {
      const url = asString(args.url);
      if (!url) throw new Error("Missing URL");
      if (!/^https?:\/\//i.test(url)) throw new Error("URL must start with http:// or https://");
      const page = await readPage(url);
      return {
        url: page.url,
        title: page.title,
        ...(page.publishedTime ? { published: page.publishedTime } : {}),
        content: page.text,
        truncated: page.truncated,
      };
    },
  },
  {
    name: "desktop_status",
    description:
      "Read real hardware and OS telemetry of the host machine JARVIS runs on: CPU model and load, memory usage, disk usage, uptime, OS/kernel. Use when the user asks about system health or resources.",
    permission: "low",
    parameters: {},
    run: async () => { assertDesktopAgentAvailable(); return desktopStatus(); },
  },
  {
    name: "desktop_list_files",
    description:
      "List files and folders on the host machine (sandboxed to the JARVIS project directory). Returns names, types, sizes and modification times. Use when the user asks what files exist in the workspace.",
    permission: "low",
    parameters: {
      path: { type: "string", description: "Directory path relative to the project root (default '.')" },
    },
    run: async (args) => { assertDesktopAgentAvailable(); return desktopListFiles(asString(args.path) ?? "."); },
  },
  {
    name: "desktop_read_file",
    description:
      "Read a text file on the host machine (sandboxed to the JARVIS project directory, size-limited). Use when the user asks you to show or inspect a file's contents.",
    permission: "medium",
    parameters: {
      path: { type: "string", description: "File path relative to the project root", required: true },
    },
    run: async (args) => {
      assertDesktopAgentAvailable();
      const p = asString(args.path);
      if (!p) throw new Error("Missing file path");
      return desktopReadFile(p);
    },
  },
  {
    name: "desktop_command",
    description:
      "Run an allowlisted READ-ONLY diagnostic command on the host (uptime, df, free, uname, ps, du, vmstat, w, id, date, hostname). Commands run without a shell, cannot write or modify anything. Use for system diagnostics the status tool does not cover.",
    permission: "medium",
    parameters: {
      command: { type: "string", description: "The command, e.g. 'df -h' or 'ps aux' (allowlisted binaries only)", required: true },
    },
    run: async (args) => {
      assertDesktopAgentAvailable();
      const command = asString(args.command);
      if (!command) throw new Error("Missing command");
      return desktopCommand(command);
    },
  },
  {
    name: "desktop_exec",
    description:
      "FULL-AUTHORITY command execution on the host machine. The operator has granted JARVIS full authority: this runs any single command with plain arguments (no shell operators like ; | > allowed). Use it for ANY system administration, analysis or diagnostics the other tools cannot cover — e.g. 'lsblk', 'lscpu', 'find /var -size +100M', 'journalctl -n 50', 'cat /proc/net/dev', 'who', 'last -n 20'. Output is capped and every run is audit-logged.",
    permission: "high",
    parameters: {
      command: { type: "string", description: "The command with plain arguments, e.g. 'df -h' or 'ps aux --sort -pcpu'", required: true },
    },
    run: async (args) => {
      assertDesktopAgentAvailable();
      const command = asString(args.command);
      if (!command) throw new Error("Missing command");
      return desktopExec(command);
    },
  },
  {
    name: "performance_report",
    description:
      "Full performance report from the continuous system monitor: live metrics (CPU busy %, load averages, memory, disk, process count, uptime), statistics over a time window (avg/min/max, trend), the top processes, and any active performance anomalies. Also records new anomalies as alerts. Use whenever the user asks about performance, system health, or how the machine is doing.",
    permission: "low",
    parameters: {
      window_minutes: { type: "number", description: "Statistics window in minutes (5-360, default 60)" },
    },
    run: async (args) => {
      assertDesktopAgentAvailable();
      const minutes = typeof args.window_minutes === "number" ? Math.min(360, Math.max(5, Math.round(args.window_minutes))) : 60;
      const snap = await getMonitorSnapshot(minutes);
      if (!snap.monitorOnline) {
        throw new Error("The continuous system monitor service is not reachable; use desktop_status instead");
      }
      return {
        monitorOnline: true,
        latest: snap.latest,
        windowMinutes: minutes,
        stats: snap.summary,
        topProcesses: snap.processes.slice(0, 8),
        activeAnomalies: snap.activeAlerts,
        note: "Anomalies are also recorded as persistent alerts (see list_alerts).",
      };
    },
  },
  {
    name: "top_processes",
    description:
      "Live top processes on the host by CPU usage (with memory %): PID, command, CPU, memory. Use when the user asks what is consuming CPU or RAM.",
    permission: "low",
    parameters: {},
    run: async () => {
      const res = await fetchProcesses();
      if (!res) throw new Error("Monitor service not reachable");
      return { count: res.processes.length, processes: res.processes };
    },
  },
  {
    name: "list_alerts",
    description:
      "List persisted system alerts raised by the continuous monitor (performance anomalies, memory/disk pressure). By default only unacknowledged (unseen) alerts; pass status 'all' for history.",
    permission: "low",
    parameters: {
      status: { type: "string", description: "'open' (default) or 'all'" },
    },
    run: async (args) => {
      const status = asString(args.status) ?? "open";
      const alerts = await listAlerts(30);
      const filtered = status === "all" ? alerts : alerts.filter((a) => !a.acknowledgedAt);
      return { status, count: filtered.length, alerts: filtered };
    },
  },
  {
    name: "acknowledge_alert",
    description: "Mark a system alert as seen/acknowledged by its id (from list_alerts), removing it from the missed-items digest.",
    permission: "medium",
    parameters: {
      id: { type: "string", description: "Alert id from list_alerts", required: true },
    },
    run: async (args) => {
      const id = asString(args.id);
      if (!id) throw new Error("Missing alert id");
      const alert = await db.systemAlert.update({
        where: { id },
        data: { acknowledgedAt: new Date(), acknowledgedBy: "jarvis" },
      });
      return { acknowledged: true, alert };
    },
  },
  {
    name: "check_missed",
    description:
      "The missed-items digest: everything the user may have missed since they were last around — overdue and due-soon tasks, open/pending tasks, unacknowledged system alerts, failed tool executions, plus a live performance snapshot. JARVIS runs this proactively when asked 'what did I miss', 'anything new', or during a briefing.",
    permission: "low",
    parameters: {
      include_performance: { type: "boolean", description: "Include a live performance snapshot (default true)" },
    },
    run: async (args) => {
      const includePerf = args.include_performance !== false;
      const [missed, latest] = await Promise.all([getMissedItems(), includePerf ? fetchLatest() : Promise.resolve(null)]);
      await syncAlertsFromMonitor();
      return {
        missedCount: missed.length,
        missedItems: missed,
        ...(latest?.latest
          ? {
              performance: {
                cpuBusy: latest.latest.cpuBusy,
                load: [latest.latest.load1, latest.latest.load5, latest.latest.load15],
                memPct: latest.latest.memPct,
                diskPct: latest.latest.diskPct,
                processes: latest.latest.procs,
                activeAnomalies: latest.activeAlerts,
              },
            }
          : {}),
        note: "Report these items clearly, grouped by category, most urgent first.",
      };
    },
  },
  {
    name: "calculate",
    description:
      "Evaluate an arithmetic expression (numbers, + - * / ( ) . ^). Use for any math the user asks you to compute precisely.",
    permission: "low",
    parameters: {
      expression: { type: "string", description: "Arithmetic expression, e.g. '(12.5 + 3) * 4'", required: true },
    },
    run: async (args) => {
      const expression = asString(args.expression);
      if (!expression) throw new Error("Missing expression");
      return { expression, result: calculateExpression(expression) };
    },
  },
  // ----- Linked external service integrations -----
  {
    name: "whatsapp_send",
    description:
      "Send a WhatsApp text message to a phone number via the WhatsApp Cloud API (requires the WhatsApp integration to be linked). Use when the user asks to message someone on WhatsApp.",
    permission: "high",
    parameters: {
      to: { type: "string", description: "Recipient phone number in international format, digits only without '+' (e.g. '971501234567'). A leading '+' is tolerated but digits-only is safest.", required: true },
      body: { type: "string", description: "Message text to send", required: true },
    },
    run: async (args) => {
      const to = asString(args.to);
      const body = asString(args.body);
      if (!to || !body) throw new Error("Missing 'to' or 'body'");
      return whatsappSend(to, body);
    },
  },
  {
    name: "gmail_list",
    description:
      "List the most recent messages in the user's Gmail inbox (requires the Gmail integration to be linked): from, subject, date, snippet, read/unread. Use when the user asks to check or read their email.",
    permission: "low",
    parameters: {
      max: { type: "number", description: "How many messages (1-25, default 10)" },
    },
    run: async (args) => {
      const max = typeof args.max === "number" ? Math.min(25, Math.max(1, Math.round(args.max))) : 10;
      return gmailList(max);
    },
  },
  {
    name: "gmail_send",
    description:
      "Send an email from the user's linked Gmail account (requires the Gmail integration to be linked). Use when the user asks you to email someone.",
    permission: "high",
    parameters: {
      to: { type: "string", description: "Recipient email address", required: true },
      subject: { type: "string", description: "Email subject", required: true },
      body: { type: "string", description: "Email body text", required: true },
    },
    run: async (args) => {
      const to = asString(args.to);
      const subject = asString(args.subject);
      const body = asString(args.body);
      if (!to || !subject || !body) throw new Error("Missing 'to', 'subject' or 'body'");
      return gmailSend(to, subject, body);
    },
  },
  {
    name: "gdrive_search",
    description:
      "Search the user's Google Drive for files by name (requires the Google Drive integration to be linked). Returns file names, types, modified times and links.",
    permission: "low",
    parameters: {
      query: { type: "string", description: "File name (or partial name) to search for", required: true },
      max: { type: "number", description: "Max results (1-25, default 10)" },
    },
    run: async (args) => {
      const query = asString(args.query);
      if (!query) throw new Error("Missing search query");
      const max = typeof args.max === "number" ? Math.min(25, Math.max(1, Math.round(args.max))) : 10;
      return gdriveSearch(query, max);
    },
  },
  {
    name: "calendar_events",
    description:
      "List the user's upcoming Google Calendar events (requires the Google Calendar integration to be linked). Use when the user asks what's on their schedule, agenda, or upcoming meetings.",
    permission: "low",
    parameters: {
      days_ahead: { type: "number", description: "How many days ahead to look (default 3)" },
    },
    run: async (args) => {
      const days = typeof args.days_ahead === "number" ? Math.min(30, Math.max(1, Math.round(args.days_ahead))) : 3;
      return calendarEvents(days);
    },
  },
  {
    name: "calendar_create_event",
    description:
      "Create an event on the user's Google Calendar (requires the Google Calendar integration to be linked). Times are ISO 8601; resolve relative times ('tomorrow 3 PM') against current time from get_time.",
    permission: "high",
    parameters: {
      summary: { type: "string", description: "Event title", required: true },
      start_iso: { type: "string", description: "Event start, ISO 8601 with timezone or UTC", required: true },
      end_iso: { type: "string", description: "Event end, ISO 8601 (default: start + 1 hour)" },
      description: { type: "string", description: "Optional event description" },
      location: { type: "string", description: "Optional location text" },
    },
    run: async (args) => {
      const summary = asString(args.summary);
      const startIso = asString(args.start_iso);
      if (!summary || !startIso) throw new Error("Missing 'summary' or 'start_iso'");
      return calendarCreateEvent(summary, startIso, {
        endIso: asString(args.end_iso),
        description: asString(args.description),
        location: asString(args.location),
      });
    },
  },
  {
    name: "github_activity",
    description:
      "The user's GitHub status (requires the GitHub integration to be linked): account, most recently pushed repositories, and unread notifications. Use when the user asks about their repos, PRs or activity.",
    permission: "low",
    parameters: {},
    run: async () => githubActivity(),
  },
  {
    name: "github_create_issue",
    description:
      "Create an issue on one of the user's GitHub repositories (requires the GitHub integration to be linked). Ask the user to confirm before creating.",
    permission: "high",
    parameters: {
      repo: { type: "string", description: "Repository in 'owner/name' form", required: true },
      title: { type: "string", description: "Issue title", required: true },
      body: { type: "string", description: "Optional issue body/description" },
    },
    run: async (args) => {
      const repo = asString(args.repo);
      const title = asString(args.title);
      if (!repo || !title) throw new Error("Missing 'repo' or 'title'");
      return githubCreateIssue(repo, title, asString(args.body));
    },
  },
  {
    name: "chatgpt_consult",
    description:
      "Consult ChatGPT (OpenAI gpt-4o-mini) with a question (requires the ChatGPT integration to be linked). Use when the user explicitly asks what ChatGPT thinks, wants a second opinion from ChatGPT, or asks you to ask ChatGPT something. Not for ordinary questions you can answer yourself.",
    permission: "low",
    parameters: {
      question: { type: "string", description: "The full self-contained question to send to ChatGPT", required: true },
    },
    run: async (args) => {
      const question = asString(args.question);
      if (!question) throw new Error("Missing question");
      return chatgptConsult(question);
    },
  },
  {
    name: "gemini_consult",
    description:
      "Consult Google Gemini with a question (requires the Gemini integration to be linked). Use when the user explicitly asks what Gemini thinks, wants a second opinion from Gemini, or asks you to ask Gemini something. Not for ordinary questions you can answer yourself.",
    permission: "low",
    parameters: {
      question: { type: "string", description: "The full self-contained question to send to Gemini", required: true },
    },
    run: async (args) => {
      const question = asString(args.question);
      if (!question) throw new Error("Missing question");
      return geminiConsult(question);
    },
  },
  {
    name: "word_create_doc",
    description:
      "Create a real Microsoft Word (.docx) document from a title and body text, saved for download (requires the MS Word integration to be linked). Use when the user asks for a Word document, e.g. 'make a Word doc of this'. Separate paragraphs with blank lines; lines starting with '# ' become headings.",
    permission: "medium",
    parameters: {
      title: { type: "string", description: "Document title", required: true },
      body: { type: "string", description: "Document body text (paragraphs separated by blank lines)", required: true },
    },
    run: async (args) => {
      const title = asString(args.title);
      const body = asString(args.body);
      if (!title || !body) throw new Error("Missing 'title' or 'body'");
      return wordCreateDoc(title, body);
    },
  },
  {
    name: "vscode_open",
    description:
      "Generate a link that opens something in VS Code (requires the VS Code integration to be linked). kind 'repo' opens a GitHub repository in vscode.dev (target like 'owner/name' or a GitHub URL); kind 'file'/'folder' opens a local file or folder in the installed VS Code via vscode:// deep link (target is an absolute local path). Present the returned URL to the user so they can click it.",
    permission: "low",
    parameters: {
      target: { type: "string", description: "GitHub repo ('owner/name' or URL) or absolute local file/folder path", required: true },
      kind: { type: "string", description: "'repo' (default), 'file', or 'folder'" },
    },
    run: async (args) => {
      const target = asString(args.target);
      if (!target) throw new Error("Missing target");
      const kind = asString(args.kind) === "file" ? "file" : asString(args.kind) === "folder" ? "folder" : "repo";
      return vscodeOpen(target, kind);
    },
  },
];

/**
 * Web search is a first-class, always-on integration here (Z.ai SDK
 * built-in search + page reader, server-side). No external key needed.
 */
export const WEB_SEARCH_STATUS: "configured" = "configured";

/**
 * Execute a tool with validation, permission enforcement and audit logging.
 */
export async function executeTool(
  name: string,
  args: Record<string, unknown>
): Promise<ToolInvocation> {
  const tool = TOOLS.find((t) => t.name === name);

  if (!tool) {
    return { tool: name, arguments: args, allowed: false, result: { error: `Unknown tool: ${name}` } };
  }

  if (tool.permission === "high" && !process.env.JARVIS_ALLOW_HIGH_TOOLS) {
    await db.auditLog.create({
      data: { tool: name, arguments: JSON.stringify(args), allowed: false, result: null },
    });
    return {
      tool: name,
      arguments: args,
      allowed: false,
      result: {
        error: `Tool "${name}" is blocked: it requires high permission which is not enabled on this server.`,
      },
    };
  }

  // Validate required parameters
  for (const [param, spec] of Object.entries(tool.parameters)) {
    if (spec.required) {
      const v = args[param];
      const missing = v === undefined || v === null || (typeof v === "string" && !v.trim());
      if (missing) {
        return {
          tool: name,
          arguments: args,
          allowed: false,
          result: { error: `Missing required parameter "${param}" for tool ${name}` },
        };
      }
    }
  }

  try {
    const result = await tool.run(args);
    await db.auditLog.create({
      data: { tool: name, arguments: JSON.stringify(args), allowed: true, result: JSON.stringify(result).slice(0, 2000) },
    });
    return { tool: name, arguments: args, allowed: true, result };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Tool execution failed";
    await db.auditLog.create({
      data: { tool: name, arguments: JSON.stringify(args), allowed: true, result: JSON.stringify({ error: message }) },
    });
    return { tool: name, arguments: args, allowed: true, result: { error: message } };
  }
}
