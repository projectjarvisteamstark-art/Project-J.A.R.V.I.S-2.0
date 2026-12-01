"use client";

import { useEffect } from "react";
import { Palette } from "lucide-react";
import { Sidebar } from "@/components/jarvis/sidebar";
import { DashboardView } from "@/components/jarvis/views/dashboard-view";
import { ConversationsView } from "@/components/jarvis/views/conversations-view";
import { MemoryView } from "@/components/jarvis/views/memory-view";
import { TasksView } from "@/components/jarvis/views/tasks-view";
import { NotesView } from "@/components/jarvis/views/notes-view";
import { IntegrationsView } from "@/components/jarvis/views/integrations-view";
import { SettingsView } from "@/components/jarvis/views/settings-view";
import { SystemView } from "@/components/jarvis/views/system-view";
import { useJarvis } from "@/hooks/jarvis/use-jarvis";
import { THEMES, useJarvisThemeControls } from "@/hooks/jarvis/use-theme";

export default function JarvisPage() {
  return <JarvisApp />;
}

function JarvisApp() {
  const view = useJarvis((s) => s.view);
  const statusMessage = useJarvis((s) => s.statusMessage);
  const loadSettings = useJarvis((s) => s.loadSettings);
  const { theme, cycle } = useJarvisThemeControls();
  const activeTheme = THEMES.find((t) => t.id === theme);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  return (
    <div className="jarvis-shell flex min-h-[100dvh] flex-col text-slate-100">
      <div className="flex flex-1 flex-col md:flex-row md:overflow-hidden">
        <Sidebar />

        <main className="flex min-h-0 flex-1 flex-col md:overflow-hidden" aria-label="JARVIS main interface">
          <div className="hud-text flex items-center gap-2 border-b border-cyan-400/10 px-3 py-2 text-[10px] tracking-[0.25em] text-cyan-100/50 sm:px-4">
            <span className="hidden sm:inline">JARVIS //</span>
            <span className="min-w-0 flex-1 truncate text-cyan-200/80">{statusMessage.toUpperCase()}</span>
            <span className="ml-auto hidden text-cyan-100/30 lg:inline">
              VOICE-ENABLED PERSONAL AI ASSISTANT
            </span>
            <button
              type="button"
              onClick={cycle}
              aria-label={`Switch interface theme (current: ${activeTheme?.label ?? theme})`}
              title={`Theme: ${activeTheme?.label ?? theme} — tap to cycle`}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-cyan-300/25 bg-cyan-300/5 px-2 text-cyan-200/80 transition-colors hover:bg-cyan-300/15 hover:text-cyan-100 sm:px-2.5"
            >
              <Palette className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden text-[9px] md:inline">{activeTheme?.label.toUpperCase() ?? "THEME"}</span>
            </button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col md:overflow-hidden">
            {view === "dashboard" && <DashboardView />}
            {view === "conversations" && <ConversationsView />}
            {view === "memory" && <MemoryView />}
            {view === "tasks" && <TasksView />}
            {view === "notes" && <NotesView />}
            {view === "integrations" && <IntegrationsView />}
            {view === "settings" && <SettingsView />}
            {view === "system" && <SystemView />}
          </div>
        </main>
      </div>

      <footer className="hud-text safe-bottom mt-auto border-t border-cyan-400/10 bg-black/30 px-4 py-2.5 text-center text-[9px] tracking-[0.2em] text-cyan-100/35 sm:py-3 sm:text-[10px]">
        <span className="hidden sm:inline">
          JARVIS — PERSONAL AI OPERATING SYSTEM · ALL TOOL ACTIONS AUDITED · MEMORY UNDER YOUR CONTROL
        </span>
        <span className="sm:hidden">JARVIS OS · ACTIONS AUDITED</span>
      </footer>
    </div>
  );
}
