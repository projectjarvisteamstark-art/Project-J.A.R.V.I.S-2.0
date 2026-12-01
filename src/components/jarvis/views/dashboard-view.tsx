"use client";

import { JarvisHologram } from "@/components/jarvis/jarvis-hologram";
import { ConversationPanel } from "@/components/jarvis/conversation-panel";
import { SystemInfo } from "@/components/jarvis/system-info";
import { HandsControl } from "@/components/jarvis/hands-control";
import { useJarvis } from "@/hooks/jarvis/use-jarvis";

/**
 * Main dashboard: 3D holographic JARVIS body + real system info on top,
 * full-width conversation stream below. When hands-free control is
 * enabled in settings, the gesture panel joins the right column — the
 * tracked hand also rotates the hologram.
 */
export function DashboardView() {
  const handsEnabled = useJarvis((s) => s.settings.handsControlEnabled === "true");

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-2 md:gap-3 md:p-3">
      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)] gap-2 md:grid-cols-[minmax(280px,1fr)_minmax(240px,320px)] md:gap-3">
        {/* 3D hologram */}
        <div className="jarvis-grid relative flex min-w-0 items-center justify-center overflow-hidden rounded-xl border border-cyan-400/10 bg-black/20 px-2 py-4">
          <JarvisHologram />
        </div>

        {/* live system info + optional hands-free control */}
        <div className="flex min-w-0 flex-col gap-2 md:gap-3">
          <SystemInfo />
          {handsEnabled && <HandsControl />}
        </div>
      </div>

      {/* conversation stream */}
      <div className="flex min-h-[320px] flex-1 flex-col">
        <ConversationPanel />
      </div>
    </div>
  );
}
