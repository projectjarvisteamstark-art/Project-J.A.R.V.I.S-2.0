"use client";

import { BookOpen, BrainCircuit, LayoutDashboard, Link2, MessageSquare, Notebook, Settings as SettingsIcon, Activity } from "lucide-react";
import { useJarvis, type JarvisView } from "@/hooks/jarvis/use-jarvis";
import { cn } from "@/lib/utils";

const NAV: { id: JarvisView; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "conversations", label: "Conversations", icon: MessageSquare },
  { id: "memory", label: "Memory", icon: BrainCircuit },
  { id: "tasks", label: "Tasks", icon: Notebook },
  { id: "notes", label: "Notes", icon: BookOpen },
  { id: "integrations", label: "Integrations", icon: Link2 },
  { id: "settings", label: "Settings", icon: SettingsIcon },
  { id: "system", label: "System Status", icon: Activity },
];

export function Sidebar() {
  const view = useJarvis((s) => s.view);
  const setView = useJarvis((s) => s.setView);
  const status = useJarvis((s) => s.status);

  const statusColor =
    status === "error" ? "bg-red-400" : status === "idle" ? "bg-cyan-300/70" : "bg-emerald-400 animate-pulse";

  return (
    <nav
      aria-label="JARVIS navigation"
      className={cn(
        // Mobile: one compact icon row pinned above the content — 44px targets, no scrolling.
        "glass-panel safe-bottom sticky top-0 z-20 mx-2 mt-2 grid grid-cols-8 gap-0.5 rounded-xl p-1.5 md:static md:z-auto",
        // md+: classic vertical rail.
        "md:mx-3 md:mt-3 md:flex md:w-56 md:flex-col md:gap-1 md:p-2 md:pb-3"
      )}
    >
      {/* brand — rail only */}
      <div className="col-span-8 hidden items-center gap-3 px-2 pb-3 pt-1 md:flex">
        <div className="core-pulse flex h-9 w-9 items-center justify-center rounded-full border-2 border-cyan-300/80 shadow-[0_0_16px_var(--hud-glow-soft)]">
          <span className="hud-text text-[10px] font-bold text-cyan-200">JVS</span>
        </div>
        <div className="min-w-0">
          <div className="hud-text whitespace-nowrap text-sm font-semibold tracking-[0.2em] text-cyan-100">JARVIS</div>
          <div className="flex items-center gap-1.5">
            <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", statusColor)} />
            <span className="hud-text truncate text-[9px] text-cyan-100/40">PERSONAL AI OS</span>
          </div>
        </div>
      </div>

      {NAV.map(({ id, label, icon: Icon }) => {
        const activeItem = view === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => setView(id)}
            aria-current={activeItem ? "page" : undefined}
            aria-label={label}
            title={label}
            className={cn(
              "flex h-11 min-w-0 items-center justify-center rounded-lg px-0 transition-colors md:h-auto md:w-full md:justify-start md:gap-2.5 md:px-3 md:py-2 md:text-left md:text-sm",
              activeItem
                ? "border border-cyan-300/30 bg-cyan-300/12 text-cyan-100 shadow-[inset_0_0_12px_var(--hud-glow-faint)]"
                : "border border-transparent text-slate-300/70 hover:bg-white/5 hover:text-slate-100"
            )}
          >
            <Icon className={cn("h-5 w-5 shrink-0 md:h-4 md:w-4", activeItem ? "text-cyan-300" : "text-slate-400")} />
            <span className="hidden whitespace-nowrap md:inline">{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
