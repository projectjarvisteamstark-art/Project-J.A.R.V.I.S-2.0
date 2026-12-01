"use client";

import { useEffect, useState } from "react";
import { Wifi, WifiOff, Mic, MicOff } from "lucide-react";
import { useJarvis } from "@/hooks/jarvis/use-jarvis";
import { cn } from "@/lib/utils";

function useClock(timezone: string) {
  const [now, setNow] = useState<string>("");
  const [date, setDate] = useState<string>("");
  useEffect(() => {
    const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
    const dfmt = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, weekday: "short", day: "2-digit", month: "short", year: "numeric" });
    const tick = () => {
      const d = new Date();
      setNow(fmt.format(d));
      setDate(dfmt.format(d));
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [timezone]);
  return { now, date };
}

function ServiceDot({ status }: { status: string }) {
  const color =
    status === "online" ? "bg-emerald-400" : status === "offline" ? "bg-red-400" : "bg-amber-400/80";
  return <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", color, status === "online" && "shadow-[0_0_6px_rgba(52,211,153,0.8)]")} />;
}

/**
 * Real system information: local clock, network connectivity, live
 * service health (from /api/health, including the continuous system
 * monitor), microphone permission state, and open system alerts.
 */
export function SystemInfo() {
  const { health, refreshHealth, micPermission, settings } = useJarvis();
  const { now, date } = useClock(settings.timezone);
  const [online, setOnline] = useState(true);
  const [openAlerts, setOpenAlerts] = useState<number | null>(null);
  const [missedCount, setMissedCount] = useState<number | null>(null);

  useEffect(() => {
    refreshHealth();
    const t = setInterval(refreshHealth, 60000);
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      clearInterval(t);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // Light poll: open alerts + missed-items count from the monitor digest
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch("/api/monitor?minutes=5");
        const data = await res.json();
        if (cancelled) return;
        setOpenAlerts((data.alerts ?? []).filter((a: { acknowledgedAt: string | null }) => !a.acknowledgedAt).length);
        setMissedCount((data.missed ?? []).length);
      } catch {
        // keep previous values
      }
    };
    void poll();
    const t = setInterval(poll, 30000);
    return () => { cancelled = true; clearInterval(t); };
  }, []);

  const services: [string, string][] = [
    ["DATABASE", health.services?.database?.status ?? "offline"],
    ["AI CORE", health.services?.ai?.status ?? "offline"],
    ["DEEPGRAM TTS", health.services?.deepgram_tts?.status ?? "offline"],
    ["DEEPGRAM STT", health.services?.deepgram_stt?.status ?? "offline"],
    ["WEB SEARCH", health.services?.web_search?.status ?? "unconfigured"],
    ["DESKTOP AGENT", health.services?.desktop_companion?.status ?? "unconfigured"],
    ["SYS MONITOR", health.services?.system_monitor?.status ?? "unconfigured"],
  ];

  return (
    <div className="glass-panel scan-line rounded-xl p-4">
      <div className="hud-text mb-3 text-[10px] uppercase tracking-[0.25em] text-cyan-200/60">SYSTEM INFORMATION</div>

      <div className="mb-3 text-center">
        <div className="hud-text text-2xl font-light tabular-nums text-cyan-100">{now || "--:--:--"}</div>
        <div className="hud-text text-[10px] text-cyan-100/40">{date || "—"} · {settings.timezone}</div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 text-slate-400">
            {online ? <Wifi className="h-3.5 w-3.5 text-emerald-400" /> : <WifiOff className="h-3.5 w-3.5 text-red-400" />}
            NETWORK
          </span>
          <span className={online ? "text-emerald-300" : "text-red-300"}>{online ? "ONLINE" : "OFFLINE"}</span>
        </div>

        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 text-slate-400">
            {micPermission === "granted" ? <Mic className="h-3.5 w-3.5 text-cyan-300" /> : <MicOff className="h-3.5 w-3.5 text-slate-500" />}
            MICROPHONE
          </span>
          <span className={micPermission === "granted" ? "text-cyan-300" : "text-slate-400"}>
            {micPermission === "granted" ? "READY" : micPermission === "denied" ? "DENIED" : "STANDBY"}
          </span>
        </div>

        {(openAlerts ?? 0) > 0 && (
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-amber-300/90">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
              SYSTEM ALERTS
            </span>
            <span className="text-amber-300">{openAlerts} OPEN</span>
          </div>
        )}

        {(missedCount ?? 0) > 0 && (
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-cyan-300/90">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-400" />
              MISSED ITEMS
            </span>
            <span className="text-cyan-300">{missedCount} TO REVIEW</span>
          </div>
        )}

        {services.map(([label, st]) => (
          <div key={label} className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-slate-400">
              <ServiceDot status={st} />
              {label}
            </span>
            <span className={st === "online" ? "text-emerald-300/90" : st === "offline" ? "text-red-300/90" : "text-amber-300/80"}>
              {st.toUpperCase()}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
