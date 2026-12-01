import { db } from "@/lib/db";

/**
 * Server-side bridge to the system-monitor mini-service (port 3010)
 * plus the alert persistence / missed-items aggregation logic shared
 * by API routes and JARVIS tools.
 */

const MONITOR_BASE = "http://127.0.0.1:3010";
const MONITOR_TIMEOUT_MS = 6_000;
/** Same kind of alert is not re-recorded within this window. */
const ALERT_DEDUPE_MS = 30 * 60_000;

// ---------- monitor client ----------
async function fetchMonitor<T>(path: string): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MONITOR_TIMEOUT_MS);
  try {
    const res = await fetch(`${MONITOR_BASE}${path}`, { signal: controller.signal, cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface MonitorSample {
  t: string;
  load1: number;
  load5: number;
  load15: number;
  cpuBusy: number;
  memTotal: number;
  memUsed: number;
  memPct: number;
  diskTotal: number;
  diskUsed: number;
  diskPct: number;
  uptime: number;
  procs: number;
}

export interface MonitorProcess {
  pid: number;
  command: string;
  cpu: number;
  mem: number;
}

export interface MonitorAlertState {
  kind: string;
  severity: "warning" | "critical";
  title: string;
  detail: string;
  since: string;
  lastSeen: string;
}

export interface MonitorSummary {
  windowMinutes: number;
  samples: number;
  load1: { avg: number; min: number; max: number };
  cpuBusy: { avg: number; min: number; max: number };
  memPct: { avg: number; min: number; max: number };
  diskPct: { avg: number; min: number; max: number };
  trend: "rising" | "falling" | "stable" | "insufficient";
  trendNote: string;
}

export interface LatestResponse {
  ok: boolean;
  latest: MonitorSample | null;
  processes: MonitorProcess[];
  activeAlerts: MonitorAlertState[];
  startedAt: string;
  sampleErrors: number;
}

export interface HistoryResponse {
  ok: boolean;
  minutes: number;
  samples: MonitorSample[];
  summary: MonitorSummary;
}

export async function fetchLatest(): Promise<LatestResponse | null> {
  return fetchMonitor<LatestResponse>("/latest");
}

export async function fetchHistory(minutes: number): Promise<HistoryResponse | null> {
  return fetchMonitor<HistoryResponse>(`/history?minutes=${minutes}`);
}

export async function fetchProcesses(): Promise<{ ok: boolean; processes: MonitorProcess[] } | null> {
  return fetchMonitor<{ ok: boolean; processes: MonitorProcess[] }>("/processes");
}

// ---------- alert persistence ----------
/**
 * Record the monitor's currently-active anomalies as durable SystemAlert
 * rows, deduplicating per kind within 30 minutes. Returns the number of
 * alerts created or updated.
 */
export async function syncAlertsFromMonitor(): Promise<number> {
  const latest = await fetchLatest();
  if (!latest?.activeAlerts || latest.activeAlerts.length === 0) return 0;

  let touched = 0;
  for (const a of latest.activeAlerts) {
    // 1) If there is an unacknowledged alert of this kind, refresh its lastSeen
    const existing = await db.systemAlert.findFirst({
      where: { kind: a.kind, acknowledgedAt: null },
      orderBy: { createdAt: "desc" },
    });
    if (existing) {
      await db.systemAlert.update({
        where: { id: existing.id },
        data: { lastSeenAt: new Date(), detail: a.detail, severity: a.severity },
      });
      touched++;
      continue;
    }
    // 2) Otherwise create a new one unless a recent (dedupe window) row exists
    const recent = await db.systemAlert.findFirst({
      where: { kind: a.kind, createdAt: { gte: new Date(Date.now() - ALERT_DEDUPE_MS) } },
      orderBy: { createdAt: "desc" },
    });
    if (recent) continue;
    await db.systemAlert.create({
      data: {
        kind: a.kind,
        severity: a.severity,
        title: a.title,
        detail: a.detail,
        source: "system-monitor",
      },
    });
    touched++;
  }
  return touched;
}

// ---------- missed-items aggregation ----------
export interface MissedItem {
  kind: "overdue_task" | "due_soon_task" | "system_alert" | "failed_tool" | "pending_task";
  severity: "info" | "warning" | "critical";
  title: string;
  detail: string;
  when?: string;
}

/**
 * Aggregate everything the user may have missed while away:
 * overdue / due-soon tasks, unacknowledged system alerts and failed
 * tool executions from the audit trail.
 */
export async function getMissedItems(): Promise<MissedItem[]> {
  const items: MissedItem[] = [];
  const now = new Date();
  const dayAhead = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  // Tasks
  const tasks = await db.task.findMany({
    where: { completed: false, OR: [{ dueAt: { not: null } }, {}] },
    orderBy: { dueAt: "asc" },
    take: 50,
  });
  for (const t of tasks) {
    if (t.dueAt && t.dueAt < now) {
      items.push({
        kind: "overdue_task",
        severity: "warning",
        title: `Overdue task: ${t.title}`,
        detail: `Was due ${t.dueAt.toLocaleString()}${t.detail ? ` — ${t.detail}` : ""}`,
        when: t.dueAt.toISOString(),
      });
    } else if (t.dueAt && t.dueAt <= dayAhead) {
      items.push({
        kind: "due_soon_task",
        severity: "info",
        title: `Task due soon: ${t.title}`,
        detail: `Due ${t.dueAt.toLocaleString()}`,
        when: t.dueAt.toISOString(),
      });
    } else if (!t.dueAt) {
      items.push({
        kind: "pending_task",
        severity: "info",
        title: `Open task: ${t.title}`,
        detail: t.detail ?? "No detail recorded",
        when: t.createdAt.toISOString(),
      });
    }
  }

  // Unacknowledged system alerts
  const alerts = await db.systemAlert.findMany({
    where: { acknowledgedAt: null },
    orderBy: [{ severity: "asc" }, { createdAt: "desc" }],
    take: 20,
  });
  for (const a of alerts) {
    items.push({
      kind: "system_alert",
      severity: (a.severity as MissedItem["severity"]) ?? "warning",
      title: a.title,
      detail: a.detail,
      when: a.createdAt.toISOString(),
    });
  }

  // Failed tool executions in the last 24h
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const audit = await db.auditLog.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 60 });
  for (const entry of audit) {
    const failed = !entry.allowed || (entry.result ?? "").includes('"error"');
    if (failed) {
      items.push({
        kind: "failed_tool",
        severity: "info",
        title: `Tool execution issue: ${entry.tool}`,
        detail: entry.allowed ? "Executed but returned an error" : "Blocked (permission denied)",
        when: entry.createdAt.toISOString(),
      });
    }
  }

  return items.slice(0, 30);
}

// ---------- combined snapshot ----------
export interface MonitorSnapshot {
  monitorOnline: boolean;
  latest: MonitorSample | null;
  processes: MonitorProcess[];
  activeAlerts: MonitorAlertState[];
  history: MonitorSample[];
  summary: MonitorSummary | null;
  startedAt: string | null;
  sampleErrors: number;
  alerts: Awaited<ReturnType<typeof listAlerts>>;
  missed: MissedItem[];
}

export async function listAlerts(limit = 25) {
  return db.systemAlert.findMany({ orderBy: { createdAt: "desc" }, take: limit });
}

export async function getMonitorSnapshot(windowMinutes = 60): Promise<MonitorSnapshot> {
  const [latest, history] = await Promise.all([fetchLatest(), fetchHistory(windowMinutes)]);
  await syncAlertsFromMonitor();
  const [alerts, missed] = await Promise.all([listAlerts(), getMissedItems()]);

  const monitorOnline = Boolean(latest?.ok);
  return {
    monitorOnline,
    latest: latest?.latest ?? null,
    processes: latest?.processes ?? [],
    activeAlerts: latest?.activeAlerts ?? [],
    history: history?.samples ?? [],
    summary: history?.summary ?? null,
    startedAt: latest?.startedAt ?? null,
    sampleErrors: latest?.sampleErrors ?? 0,
    alerts,
    missed,
  };
}
