import os from "node:os";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";

/**
 * JARVIS System Monitor — continuous host telemetry service.
 *
 * Samples the host every 10 seconds (CPU, memory, disk, load, top
 * processes), keeps a 6-hour ring buffer, and runs anomaly rules
 * (sustained CPU load / memory pressure / disk pressure). The Next.js
 * app consumes it over HTTP on port 3010 (server-side fetch only).
 */

const PORT = 3010;
const SAMPLE_INTERVAL_MS = 10_000;
const MAX_SAMPLES = 2160; // 6h at 10s
const PROCESS_REFRESH_EVERY = 6; // refresh process table every 6 samples (~60s)
const SUSTAIN_SAMPLES = 6; // anomaly must hold ~60s before alerting

// ---------- types ----------
interface Sample {
  t: string; // ISO timestamp
  load1: number;
  load5: number;
  load15: number;
  cpuBusy: number; // 0..100 busy% since previous sample
  memTotal: number; // bytes
  memUsed: number; // bytes
  memPct: number;
  diskTotal: number;
  diskUsed: number;
  diskPct: number;
  uptime: number;
  procs: number;
}

interface ProcessInfo {
  pid: number;
  command: string;
  cpu: number;
  mem: number;
}

interface ActiveAlert {
  kind: string;
  severity: "warning" | "critical";
  title: string;
  detail: string;
  since: string;
  lastSeen: string;
}

// ---------- state ----------
const samples: Sample[] = [];
let processes: ProcessInfo[] = [];
let processTableStale = true;
const cpuTimes = { idle: 0, total: 0 };
const activeAlerts = new Map<string, ActiveAlert>();
const alertCounters = new Map<string, number>(); // kind -> consecutive breaches
let startedAt = new Date().toISOString();
let sampleErrors = 0;

// ---------- helpers ----------
function exec(cmd: string, args: string[], timeout = 8000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, maxBuffer: 128 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err && !stdout) reject(err instanceof Error ? err : new Error(String(err)));
      else resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "unknown";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

async function diskUsage(): Promise<{ total: number; used: number; pct: number } | null> {
  try {
    const st = await fs.statfs("/");
    const bs = typeof st.bsize === "number" ? st.bsize : 4096;
    const total = st.blocks * bs;
    const avail = st.bavail * bs;
    const used = total - avail;
    return { total, used, pct: total > 0 ? (used / total) * 100 : 0 };
  } catch {
    return null;
  }
}

async function refreshProcesses(): Promise<void> {
  try {
    const { stdout } = await exec("ps", ["-eo", "pid,pcpu,pmem,comm", "--sort", "-pcpu"], 8000);
    const lines = stdout.trim().split("\n");
    processes = lines
      .slice(1, 16) // header + top 15
      .map((line) => line.trim().split(/\s+/))
      .filter((p) => p.length >= 4 && !Number.isNaN(Number(p[1])))
      .map((p) => ({ pid: Number(p[0]), cpu: Number(p[1]), mem: Number(p[2]), command: p.slice(3).join(" ") }));
  } catch {
    // keep previous process table
  }
}

function countCpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

// ---------- sampling ----------
async function takeSample(): Promise<void> {
  const now = countCpuTimes();
  const idleDelta = Math.max(0, now.idle - cpuTimes.idle);
  const totalDelta = Math.max(0, now.total - cpuTimes.total);
  const cpuBusy = totalDelta > 0 ? Math.min(100, ((totalDelta - idleDelta) / totalDelta) * 100) : 0;
  cpuTimes.idle = now.idle;
  cpuTimes.total = now.total;

  const load = os.loadavg();
  const memTotal = os.totalmem();
  const memFree = os.freemem();
  const memUsed = memTotal - memFree;
  const disk = await diskUsage();

  let procCount = 0;
  try {
    const { stdout } = await exec("ps", ["--no-headers", "-e"], 6000);
    procCount = stdout.trim().split("\n").filter(Boolean).length;
  } catch {
    procCount = processes.length > 0 ? processes.length : 0;
  }

  const sample: Sample = {
    t: new Date().toISOString(),
    load1: Number(load[0].toFixed(2)),
    load5: Number(load[1].toFixed(2)),
    load15: Number(load[2].toFixed(2)),
    cpuBusy: Number(cpuBusy.toFixed(1)),
    memTotal,
    memUsed,
    memPct: memTotal > 0 ? Number(((memUsed / memTotal) * 100).toFixed(1)) : 0,
    diskTotal: disk?.total ?? 0,
    diskUsed: disk?.used ?? 0,
    diskPct: disk ? Number(disk.pct.toFixed(1)) : 0,
    uptime: Math.floor(os.uptime()),
    procs: procCount,
  };
  samples.push(sample);
  if (samples.length > MAX_SAMPLES) samples.shift();

  processTableStale = (samples.length % PROCESS_REFRESH_EVERY === 0);
  if (processTableStale || processes.length === 0) await refreshProcesses();

  evaluateAlerts(sample);
}

// ---------- anomaly rules ----------
function evaluateAlerts(s: Sample): void {
  const cores = os.cpus().length || 1;
  // Rule templates omit the timing fields — those are stamped when the
  // alert is actually raised (below).
  const breaches: Array<[boolean, Omit<ActiveAlert, "since" | "lastSeen">]> = [
    [
      s.load15 > cores * 1.2 && s.load1 > cores,
      {
        kind: "high_cpu_load",
        severity: "warning",
        title: "Sustained high CPU load",
        detail: `Load average ${s.load1}/${s.load5}/${s.load15} with ${cores} cores for over a minute (CPU busy ${s.cpuBusy}%).`,
      },
    ],
    [
      s.memPct > 85,
      {
        kind: "memory_pressure",
        severity: s.memPct > 92 ? "critical" : "warning",
        title: "Memory pressure",
        detail: `${s.memPct}% of RAM in use (${fmtBytes(s.memUsed)} of ${fmtBytes(s.memTotal)}).`,
      },
    ],
    [
      s.diskPct > 85,
      {
        kind: "disk_pressure",
        severity: s.diskPct > 92 ? "critical" : "warning",
        title: "Disk usage high",
        detail: `${s.diskPct}% of the root filesystem in use (${fmtBytes(s.diskUsed)} of ${fmtBytes(s.diskTotal)}).`,
      },
    ],
  ];

  for (const [condition, alert] of breaches) {
    const count = (alertCounters.get(alert.kind) ?? 0) + (condition ? 1 : 0);
    alertCounters.set(alert.kind, count);

    if (condition && count >= SUSTAIN_SAMPLES) {
      const existing = activeAlerts.get(alert.kind);
      const nowIso = new Date().toISOString();
      if (existing) {
        existing.lastSeen = nowIso;
        existing.detail = alert.detail;
      } else {
        activeAlerts.set(alert.kind, { ...alert, since: nowIso, lastSeen: nowIso });
      }
    } else if (!condition && activeAlerts.has(alert.kind) && count === 0) {
      // condition cleared for a full window -> resolve the alert
      activeAlerts.delete(alert.kind);
    }
  }

  // Auto-resolve: if an alert hasn't been seen breaching for 5+ minutes, clear it
  const cutoff = Date.now() - 5 * 60_000;
  for (const [kind, a] of activeAlerts) {
    if (new Date(a.lastSeen).getTime() < cutoff) activeAlerts.delete(kind);
  }
}

// ---------- summaries ----------
interface WindowSummary {
  windowMinutes: number;
  samples: number;
  load1: { avg: number; min: number; max: number };
  cpuBusy: { avg: number; min: number; max: number };
  memPct: { avg: number; min: number; max: number };
  diskPct: { avg: number; min: number; max: number };
  trend: "rising" | "falling" | "stable" | "insufficient";
  trendNote: string;
}

function history(minutes: number): Sample[] {
  const cutoff = Date.now() - minutes * 60_000;
  return samples.filter((s) => new Date(s.t).getTime() >= cutoff);
}

function summarize(windowMinutes: number): WindowSummary {
  const win = history(windowMinutes);
  if (win.length < 4) {
    return {
      windowMinutes,
      samples: win.length,
      load1: { avg: 0, min: 0, max: 0 },
      cpuBusy: { avg: 0, min: 0, max: 0 },
      memPct: { avg: 0, min: 0, max: 0 },
      diskPct: { avg: 0, min: 0, max: 0 },
      trend: "insufficient",
      trendNote: "not enough samples yet — monitor just started",
    };
  }
  const stat = (pick: (s: Sample) => number) => {
    const vals = win.map(pick);
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    return { avg: Number(avg.toFixed(2)), min: Number(Math.min(...vals).toFixed(2)), max: Number(Math.max(...vals).toFixed(2)) };
  };
  const load1 = stat((s) => s.load1);
  const cpuBusy = stat((s) => s.cpuBusy);
  const memPct = stat((s) => s.memPct);
  const diskPct = stat((s) => s.diskPct);

  // Trend: compare the most recent quarter of the window to the previous quarter
  const q = Math.max(3, Math.floor(win.length / 4));
  const recent = win.slice(-q);
  const prior = win.slice(-2 * q, -q);
  const avgOf = (arr: Sample[], pick: (s: Sample) => number) =>
    arr.length > 0 ? arr.reduce((a, s) => a + pick(s), 0) / arr.length : 0;
  const recentCpu = avgOf(recent, (s) => s.cpuBusy + s.load1 * 20);
  const priorCpu = avgOf(prior, (s) => s.cpuBusy + s.load1 * 20);
  const delta = recentCpu - priorCpu;
  const trend = delta > 5 ? "rising" : delta < -5 ? "falling" : "stable";

  return {
    windowMinutes,
    samples: win.length,
    load1,
    cpuBusy,
    memPct,
    diskPct,
    trend,
    trendNote: `CPU+load ${delta > 5 ? "climbing" : delta < -5 ? "easing" : "holding steady"} over the last quarter of the window (${delta >= 0 ? "+" : ""}${delta.toFixed(1)} pts)`,
  };
}

// ---------- runtime ----------
// Bun runtime global (this mini-service runs under Bun, whose types are
// not installed in this workspace) — minimal ambient declaration.
declare const Bun: {
  serve(options: {
    port: number;
    fetch: (req: Request) => Promise<Response> | Response;
  }): unknown;
};

// ---------- HTTP API ----------
const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const minutes = Math.min(360, Math.max(1, Number(url.searchParams.get("minutes") ?? 60) || 60));

    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

    if (path === "/health") {
      return json({ ok: true, port: PORT, startedAt, samples: samples.length, sampleErrors, activeAlerts: activeAlerts.size });
    }

    if (path === "/latest") {
      const last = samples[samples.length - 1];
      return json({
        ok: true,
        latest: last ?? null,
        processes: processes.slice(0, 10),
        activeAlerts: [...activeAlerts.values()],
        startedAt,
        sampleErrors,
      });
    }

    if (path === "/history") {
      return json({ ok: true, minutes, samples: history(minutes), summary: summarize(minutes) });
    }

    if (path === "/processes") {
      await refreshProcesses();
      return json({ ok: true, processes });
    }

    if (path === "/summary") {
      return json({ ok: true, summary: summarize(minutes), activeAlerts: [...activeAlerts.values()] });
    }

    return json({ ok: false, error: "not found", paths: ["/health", "/latest", "/history", "/processes", "/summary"] }, 404);
  },
});

console.log(`[system-monitor] listening on port ${PORT}`);

// Prime the CPU baseline, then sample on an interval. Failures never
// kill the loop — they are counted and reported via /health.
await takeSample().catch((e) => { sampleErrors++; console.error("[system-monitor] first sample failed:", e); });
setInterval(() => {
  void takeSample().catch((e) => { sampleErrors++; console.error("[system-monitor] sample failed:", e); });
}, SAMPLE_INTERVAL_MS);

export { server };
