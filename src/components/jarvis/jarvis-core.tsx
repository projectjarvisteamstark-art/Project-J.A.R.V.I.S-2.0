"use client";

import { useJarvis, type JarvisStatus } from "@/hooks/jarvis/use-jarvis";
import { useJarvisTheme } from "@/hooks/jarvis/use-theme";

const STATE_LABELS: Record<JarvisStatus, string> = {
  idle: "SYSTEM IDLE",
  listening: "LISTENING",
  processing: "PROCESSING",
  thinking: "THINKING",
  speaking: "SPEAKING",
  executing: "EXECUTING TASK",
  error: "ERROR",
};

const STATE_COLORS: Record<JarvisStatus, string> = {
  idle: "rgba(0, 229, 255, 0.75)", // overridden per theme below
  listening: "rgba(0, 255, 190, 0.95)",
  processing: "rgba(255, 200, 60, 0.9)",
  thinking: "rgba(150, 120, 255, 0.9)",
  speaking: "rgba(0, 190, 255, 1)",
  executing: "rgba(255, 170, 40, 0.95)",
  error: "rgba(255, 80, 90, 0.95)",
};

/** 2D-core idle tint per interface theme (semantic states stay fixed). */
const IDLE_COLORS: Record<string, string> = {
  classic: "rgba(0, 229, 255, 0.75)",
  workshop: "rgba(255, 191, 36, 0.8)",
  tower: "rgba(160, 195, 230, 0.8)",
  ultron: "rgba(255, 110, 120, 0.8)",
};

/**
 * The JARVIS core: an animated holographic reactor. Rings rotate at
 * different speeds, the central core pulses (faster when active) and
 * reacts to live mic amplitude while listening.
 */
export function JarvisCore() {
  const status = useJarvis((s) => s.status);
  const audioLevel = useJarvis((s) => s.audioLevel);
  const isRecording = useJarvis((s) => s.isRecording);
  const theme = useJarvisTheme();

  const color = status === "idle" ? IDLE_COLORS[theme] ?? STATE_COLORS.idle : STATE_COLORS[status];
  const active = status !== "idle";
  const scale = 1 + (isRecording ? Math.min(audioLevel, 1) * 0.18 : 0);

  return (
    <div className="relative flex flex-col items-center select-none" aria-label={`JARVIS state: ${STATE_LABELS[status]}`}>
      <div
        className="relative h-[230px] w-[230px] sm:h-[260px] sm:w-[260px]"
        style={{ transform: `scale(${scale.toFixed(3)})`, transition: "transform 90ms linear" }}
      >
        {/* outer dashed orbit */}
        <div className="absolute inset-0 rounded-full border border-dashed" style={{ borderColor: `color-mix(in srgb, ${color} 35%, transparent)`, opacity: 0.7 }} />
        <div className="ring-spin-slow absolute inset-0 rounded-full">
          <div
            className="absolute inset-0 rounded-full"
            style={{
              background: `conic-gradient(from 0deg, transparent 0deg, ${color} 12deg, transparent 30deg, transparent 180deg, ${color} 14deg, transparent 200deg)`,
              mask: "radial-gradient(farthest-side, transparent calc(100% - 3px), black calc(100% - 2px))",
              WebkitMask: "radial-gradient(farthest-side, transparent calc(100% - 3px), black calc(100% - 2px))",
            }}
          />
        </div>

        {/* ring 3 */}
        <div className="ring-spin-med absolute inset-[14px] rounded-full">
          <div
            className="absolute inset-0 rounded-full"
            style={{
              background: `conic-gradient(from 120deg, transparent 0deg, ${color} 40deg, transparent 90deg, transparent 200deg, ${color} 30deg, transparent 260deg)`,
              mask: "radial-gradient(farthest-side, transparent calc(100% - 5px), black calc(100% - 4px))",
              WebkitMask: "radial-gradient(farthest-side, transparent calc(100% - 5px), black calc(100% - 4px))",
              opacity: 0.85,
            }}
          />
          {/* ring 3 plain track */}
          <div className="absolute inset-0 rounded-full border" style={{ borderColor: `color-mix(in srgb, ${color} 18%, transparent)` }} />
        </div>

        {/* ring 2 counter-rotating */}
        <div className="ring-spin-fast absolute inset-[34px] rounded-full">
          <div
            className="absolute inset-0 rounded-full"
            style={{
              background: `conic-gradient(from 200deg, transparent 0deg, ${color} 70deg, transparent 110deg)`,
              mask: "radial-gradient(farthest-side, transparent calc(100% - 7px), black calc(100% - 6px))",
              WebkitMask: "radial-gradient(farthest-side, transparent calc(100% - 7px), black calc(100% - 6px))",
            }}
          />
          <div className="absolute inset-0 rounded-full border border-dashed" style={{ borderColor: `color-mix(in srgb, ${color} 25%, transparent)` }} />
        </div>

        {/* inner solid ring */}
        <div
          className={`absolute inset-[52px] rounded-full border-2 ${active ? "core-active" : "core-pulse"}`}
          style={{ borderColor: color, boxShadow: `0 0 16px 2px color-mix(in srgb, ${color} 45%, transparent)` }}
        />

        {/* glowing core */}
        <div
          className={`absolute inset-[70px] rounded-full ${active ? "core-active" : "core-pulse"}`}
          style={{
            background: `radial-gradient(circle at 50% 42%, color-mix(in srgb, ${color} 90%, white), color-mix(in srgb, ${color} 55%, transparent) 55%, transparent 75%)`,
            boxShadow: `0 0 40px 10px color-mix(in srgb, ${color} 35%, transparent)`,
          }}
        />

        {/* tick marks */}
        {Array.from({ length: 24 }).map((_, i) => (
          <div
            key={i}
            className="absolute left-1/2 top-1/2 origin-top"
            style={{
              height: "50%",
              transform: `rotate(${i * 15}deg) translateY(-100%)`,
            }}
          >
            <div
              style={{
                width: i % 6 === 0 ? 3 : 1,
                height: i % 6 === 0 ? 8 : 4,
                background: color,
                opacity: i % 6 === 0 ? 0.75 : 0.35,
                borderRadius: 1,
                margin: "0 auto",
              }}
            />
          </div>
        ))}
      </div>

      {/* state label */}
      <div className="mt-4 flex items-center gap-3">
        <span
          className={`h-2 w-2 rounded-full ${status !== "idle" ? "core-active" : "core-pulse"}`}
          style={{ background: color, boxShadow: `0 0 10px 2px color-mix(in srgb, ${color} 60%, transparent)` }}
        />
        <span className="hud-text text-xs sm:text-sm font-medium" style={{ color }}>
          {STATE_LABELS[status]}
        </span>
      </div>
    </div>
  );
}
