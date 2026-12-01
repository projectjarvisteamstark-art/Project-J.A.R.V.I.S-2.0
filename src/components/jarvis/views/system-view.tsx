"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, RefreshCw, Cpu, HardDrive, MemoryStick, AlertTriangle, Check, Bell, ListChecks, TrendingUp, TrendingDown, Minus, Monitor } from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import { useJarvis } from "@/hooks/jarvis/use-jarvis";
import { cn } from "@/lib/utils";

interface Snapshot {
  monitorOnline: boolean;
  latest: {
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
  } | null;
  processes: Array<{ pid: number; command: string; cpu: number; mem: number }>;
  activeAlerts: Array<{ kind: string; severity: string; title: string; detail: string; since: string }>;
  history: Array<{ t: string; cpuBusy: number; memPct: number; diskPct: number; load1: number }>;
  summary: {
    windowMinutes: number;
    samples: number;
    cpuBusy: { avg: number; min: number; max: number };
    memPct: { avg: number; min: number; max: number };
    trend: "rising" | "falling" | "stable" | "insufficient";
    trendNote: string;
  } | null;
  startedAt: string | null;
  sampleErrors: number;
  alerts: Array<{
    id: string;
    kind: string;
    severity: string;
    title: string;
    detail: string;
    createdAt: string;
    acknowledgedAt: string | null;
  }>;
  missed: Array<{ kind: string; severity: string; title: string; detail: string; when?: string }>;
  error?: string;
}

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function fmtUptime(secs: number): string {
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0) parts.push(`${h}h`);
  parts.push(`${m}m`);
  return parts.join(" ");
}

const chartData = (history: Snapshot["history"]) =>
  history.map((s) => ({
    time: new Date(s.t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    "CPU busy %": s.cpuBusy,
    "Memory %": s.memPct,
    "Disk %": s.diskPct,
  }));

const TrendIcon = ({ trend }: { trend: string }) =>
  trend === "rising" ? <TrendingUp className="h-3.5 w-3.5 text-amber-300" /> :
  trend === "falling" ? <TrendingDown className="h-3.5 w-3.5 text-emerald-300" /> :
  <Minus className="h-3.5 w-3.5 text-slate-400" />;

const severityColor = (s: string) =>
  s === "critical" ? "border border-red-300/30 bg-red-300/10 text-red-300" :
  s === "warning" ? "border border-amber-300/30 bg-amber-300/10 text-amber-300" :
  "border border-cyan-300/30 bg-cyan-300/10 text-cyan-300";

export function SystemView() {
  const { health, refreshHealth } = useJarvis();
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [window, setWindow] = useState<"30" | "60" | "180">("60");

  const loadSnapshot = useCallback(async (win: string) => {
    try {
      const res = await fetch(`/api/monitor?minutes=${win}`);
      const data = (await res.json()) as Snapshot;
      setSnap(data);
    } catch {
      setSnap(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
    void loadSnapshot(window);
    const t = setInterval(() => void loadSnapshot(window), 15_000);
    return () => clearInterval(t);
  }, [window, loadSnapshot, refreshHealth]);

  const acknowledge = async (id: string) => {
    await fetch("/api/monitor/alerts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    }).catch(() => undefined);
    void loadSnapshot(window);
  };

  const entries = Object.entries(health.services ?? []);
  const openAlerts = (snap?.alerts ?? []).filter((a) => !a.acknowledgedAt);
  const missed = snap?.missed ?? [];

  const latest = snap?.latest;
  const summary = snap?.summary;

  return (
    <div className="glass-panel m-2 min-h-0 flex-1 overflow-y-auto rounded-xl p-4 md:m-3 md:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="hud-text flex items-center gap-2 text-sm uppercase tracking-[0.2em] text-cyan-100">
          <Activity className="h-4 w-4 text-cyan-300" /> System Status · Full Authority
        </h2>
        <div className="flex items-center gap-2">
          <div className="flex overflow-hidden rounded-full border border-cyan-300/30">
            {(["30", "60", "180"] as const).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setWindow(w)}
                className={cn(
                  "px-3 py-1.5 text-xs transition-colors",
                  window === w ? "bg-cyan-300/20 text-cyan-100" : "text-slate-400 hover:bg-cyan-300/10"
                )}
              >
                {w}m
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => { void loadSnapshot(window); void refreshHealth(); }}
            className="hud-text flex items-center gap-1.5 rounded-full border border-cyan-300/30 bg-cyan-300/10 px-3 py-1.5 text-xs text-cyan-200 hover:bg-cyan-300/20"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} /> RE-RUN DIAGNOSTICS
          </button>
        </div>
      </div>

      {/* ---- live performance ---- */}
      <section aria-label="Live performance">
        <div className="mb-2 flex items-center gap-2">
          <Monitor className="h-3.5 w-3.5 text-cyan-300" />
          <h3 className="hud-text text-[11px] uppercase tracking-[0.25em] text-cyan-200/80">Live performance · sampled every 10s</h3>
          <span className={cn("hud-text rounded-full px-2 py-0.5 text-[9px]", snap?.monitorOnline ? "border border-emerald-300/30 bg-emerald-300/10 text-emerald-300" : "border border-red-300/30 bg-red-300/10 text-red-300")}>
            {snap?.monitorOnline ? "MONITOR ACTIVE" : "MONITOR OFFLINE"}
          </span>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-white/8 bg-white/[0.03] p-3">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-slate-400"><Cpu className="h-3 w-3 text-cyan-300" /> CPU busy</div>
            <div className="hud-text mt-1 text-xl tabular-nums text-cyan-100">{latest ? `${latest.cpuBusy.toFixed(1)}%` : "—"}</div>
            <div className="text-[10px] text-slate-500">load {latest ? `${latest.load1} / ${latest.load5} / ${latest.load15}` : "—"}</div>
          </div>
          <div className="rounded-lg border border-white/8 bg-white/[0.03] p-3">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-slate-400"><MemoryStick className="h-3 w-3 text-cyan-300" /> Memory</div>
            <div className="hud-text mt-1 text-xl tabular-nums text-cyan-100">{latest ? `${latest.memPct.toFixed(1)}%` : "—"}</div>
            <div className="text-[10px] text-slate-500">{latest ? `${fmtBytes(latest.memUsed)} / ${fmtBytes(latest.memTotal)}` : "—"}</div>
          </div>
          <div className="rounded-lg border border-white/8 bg-white/[0.03] p-3">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-slate-400"><HardDrive className="h-3 w-3 text-cyan-300" /> Disk</div>
            <div className="hud-text mt-1 text-xl tabular-nums text-cyan-100">{latest ? `${latest.diskPct.toFixed(1)}%` : "—"}</div>
            <div className="text-[10px] text-slate-500">{latest ? `${fmtBytes(latest.diskUsed)} / ${fmtBytes(latest.diskTotal)}` : "—"}</div>
          </div>
          <div className="rounded-lg border border-white/8 bg-white/[0.03] p-3">
            <div className="text-[10px] uppercase tracking-widest text-slate-400">Host</div>
            <div className="hud-text mt-1 text-sm tabular-nums text-cyan-100">{latest ? `${latest.procs} procs` : "—"}</div>
            <div className="text-[10px] text-slate-500">uptime {latest ? fmtUptime(latest.uptime) : "—"}</div>
          </div>
        </div>

        {/* trend chart */}
        <div className="mt-3 h-56 rounded-lg border border-white/8 bg-black/20 p-2">
          {snap?.history && snap.history.length > 1 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData(snap.history)} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                <defs>
                  <linearGradient id="cpuGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#22d3ee" stopOpacity={0.4} />
                    <stop offset="100%" stopColor="#22d3ee" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="memGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#34d399" stopOpacity={0.4} />
                    <stop offset="100%" stopColor="#34d399" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="diskGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#fbbf24" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="#fbbf24" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                <XAxis dataKey="time" tick={{ fill: "#64748b", fontSize: 10 }} tickFormatter={(v: string) => v.slice(0, 5)} interval="preserveStartEnd" minTickGap={40} />
                <YAxis domain={[0, 100]} tick={{ fill: "#64748b", fontSize: 10 }} />
                <Tooltip contentStyle={{ background: "rgba(2,6,23,0.92)", border: "1px solid rgba(34,211,238,0.25)", borderRadius: 8, fontSize: 11 }} />
                <Legend wrapperStyle={{ fontSize: 10, color: "#94a3b8" }} />
                <Area type="monotone" dataKey="CPU busy %" stroke="#22d3ee" strokeWidth={1.5} fill="url(#cpuGrad)" isAnimationActive={false} />
                <Area type="monotone" dataKey="Memory %" stroke="#34d399" strokeWidth={1.5} fill="url(#memGrad)" isAnimationActive={false} />
                <Area type="monotone" dataKey="Disk %" stroke="#fbbf24" strokeWidth={1.5} fill="url(#diskGrad)" isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-cyan-100/40">COLLECTING SAMPLES — CHART APPEARS WITHIN ~30 SECONDS…</div>
          )}
        </div>

        {summary && (
          <p className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
            <TrendIcon trend={summary.trend} />
            <span>
              {summary.windowMinutes}min avg: CPU {summary.cpuBusy.avg}% · RAM {summary.memPct.avg}% · {summary.samples} samples · {summary.trendNote}
            </span>
          </p>
        )}
      </section>

      {/* ---- top processes ---- */}
      <section aria-label="Top processes" className="mt-6">
        <h3 className="hud-text mb-2 text-[11px] uppercase tracking-[0.25em] text-cyan-200/80">Top processes by CPU</h3>
        <div className="overflow-x-auto rounded-lg border border-white/8">
          <table className="w-full min-w-[480px] text-left text-xs">
            <thead className="bg-white/[0.04] text-[10px] uppercase tracking-widest text-slate-400">
              <tr>
                <th className="px-3 py-2">PID</th>
                <th className="px-3 py-2">Command</th>
                <th className="px-3 py-2 text-right">CPU %</th>
                <th className="px-3 py-2 text-right">MEM %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {(snap?.processes ?? []).slice(0, 8).map((p) => (
                <tr key={p.pid} className="hover:bg-white/[0.03]">
                  <td className="px-3 py-1.5 tabular-nums text-slate-500">{p.pid}</td>
                  <td className="max-w-[280px] truncate px-3 py-1.5 text-slate-300">{p.command}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-cyan-200">{p.cpu.toFixed(1)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-emerald-200">{p.mem.toFixed(1)}</td>
                </tr>
              ))}
              {(snap?.processes ?? []).length === 0 && (
                <tr><td colSpan={4} className="px-3 py-3 text-center text-slate-500">PROCESS TABLE LOADING…</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* ---- alerts feed ---- */}
      <section aria-label="System alerts" className="mt-6">
        <h3 className="hud-text mb-2 flex items-center gap-1.5 text-[11px] uppercase tracking-[0.25em] text-cyan-200/80">
          <AlertTriangle className="h-3.5 w-3.5 text-amber-300" /> System alerts
          <span className="rounded-full border border-amber-300/30 bg-amber-300/10 px-2 py-0.5 text-[9px] text-amber-300">{openAlerts.length} open</span>
        </h3>
        <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
          {(snap?.alerts ?? []).slice(0, 15).map((a) => (
            <div key={a.id} className={cn("flex items-start justify-between gap-3 rounded-lg border p-3", a.acknowledgedAt ? "border-white/8 bg-white/[0.02] opacity-60" : "border-white/10 bg-white/[0.04]")}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("hud-text rounded-full px-2 py-0.5 text-[9px]", severityColor(a.severity))}>{a.severity.toUpperCase()}</span>
                  <span className="text-xs text-slate-200">{a.title}</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-slate-500">{a.detail}</p>
                <p className="mt-0.5 text-[10px] text-slate-600">{new Date(a.createdAt).toLocaleString()} · {a.kind}</p>
              </div>
              {!a.acknowledgedAt && (
                <button
                  type="button"
                  onClick={() => void acknowledge(a.id)}
                  className="hud-text flex shrink-0 items-center gap-1 rounded-full border border-emerald-300/30 bg-emerald-300/10 px-2.5 py-1 text-[10px] text-emerald-300 hover:bg-emerald-300/20"
                >
                  <Check className="h-3 w-3" /> ACK
                </button>
              )}
            </div>
          ))}
          {(snap?.alerts ?? []).length === 0 && (
            <div className="rounded-lg border border-emerald-300/20 bg-emerald-300/5 p-3 text-xs text-emerald-200/70">
              No alerts recorded — all performance metrics within normal parameters.
            </div>
          )}
        </div>
      </section>

      {/* ---- missed items ---- */}
      <section aria-label="Missed items digest" className="mt-6">
        <h3 className="hud-text mb-2 flex items-center gap-1.5 text-[11px] uppercase tracking-[0.25em] text-cyan-200/80">
          <Bell className="h-3.5 w-3.5 text-cyan-300" /> Missed-items digest
        </h3>
        <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
          {missed.length > 0 ? (
            missed.map((m, i) => (
              <div key={`${m.kind}-${i}`} className="flex items-start gap-2.5 rounded-lg border border-white/8 bg-white/[0.03] p-2.5">
                <span className={cn("mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[9px]", severityColor(m.severity))}>
                  {m.kind.replace(/_/g, " ").toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="text-xs text-slate-200">{m.title}</p>
                  <p className="text-[11px] leading-snug text-slate-500">{m.detail}</p>
                </div>
              </div>
            ))
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-300/20 bg-emerald-300/5 p-3 text-xs text-emerald-200/70">
              <ListChecks className="h-3.5 w-3.5" /> Nothing missed — no overdue tasks, unacknowledged alerts or failed operations.
            </div>
          )}
        </div>
      </section>

      {/* ---- service health ---- */}
      <section aria-label="Service health" className="mt-6">
        <h3 className="hud-text mb-2 text-[11px] uppercase tracking-[0.25em] text-cyan-200/80">Service diagnostics</h3>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {entries.map(([name, svc]) => (
            <div key={name} className="rounded-lg border border-white/8 bg-white/[0.03] p-3">
              <div className="flex items-center justify-between">
                <span className="hud-text text-[10px] uppercase tracking-widest text-slate-300">{name.replace(/_/g, " ")}</span>
                <span
                  className={cn(
                    "hud-text rounded-full px-2 py-0.5 text-[9px]",
                    svc.status === "online" && "border border-emerald-300/30 bg-emerald-300/10 text-emerald-300",
                    svc.status === "offline" && "border border-red-300/30 bg-red-300/10 text-red-300",
                    svc.status === "unconfigured" && "border border-amber-300/30 bg-amber-300/10 text-amber-300/90"
                  )}
                >
                  {svc.status.toUpperCase()}
                </span>
              </div>
              {svc.detail && <p className="mt-1 text-[11px] leading-snug text-slate-500">{svc.detail}</p>}
            </div>
          ))}
          {entries.length === 0 && <p className="hud-text text-xs text-cyan-100/40">RUNNING DIAGNOSTICS…</p>}
        </div>
      </section>

      <div className="mt-6 rounded-lg border border-emerald-300/20 bg-emerald-300/5 p-4">
        <h3 className="hud-text mb-2 text-[11px] uppercase tracking-[0.2em] text-emerald-200/80">Active authority and integrations</h3>
        <ul className="list-inside list-disc space-y-1 text-xs leading-relaxed text-slate-400">
          <li>Full host authority granted: the desktop agent executes any single command with plain arguments (desktop_exec), audit-logged, in addition to telemetry, file access and diagnostics.</li>
          <li>Continuous monitoring is live: the host is sampled every 10 seconds with a 6-hour history; anomalies (CPU load, memory, disk pressure) raise persistent alerts shown above.</li>
          <li>The missed-items digest aggregates overdue tasks, unacknowledged alerts and failed operations — ask JARVIS "what did I miss" for the same digest by voice or text.</li>
          <li>Web search and page reading are live (Z.ai search + page reader); all tool executions are written to the audit log (server-side).</li>
          <li>External personal messaging (email, phone, chat apps on other devices) is not connected in this deployment; JARVIS will say so rather than pretend otherwise.</li>
        </ul>
      </div>
    </div>
  );
}
