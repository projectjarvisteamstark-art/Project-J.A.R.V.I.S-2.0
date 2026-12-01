"use client";

import { Component, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Canvas } from "@react-three/fiber";
import { EffectComposer, Bloom } from "@react-three/postprocessing";
import * as THREE from "three";
import { useJarvis, type JarvisStatus } from "@/hooks/jarvis/use-jarvis";
import { useJarvisTheme } from "@/hooks/jarvis/use-theme";
import { JarvisCore } from "./jarvis-core";
import { JarvisOrb, type DragState } from "./jarvis-orb";
import { holoControl, HOLO_ZOOM_MAX, HOLO_ZOOM_MIN, registerHoloCanvas } from "@/lib/client/holo-control";

const STATE_LABELS: Record<JarvisStatus, string> = {
  idle: "SYSTEM IDLE",
  listening: "LISTENING",
  processing: "PROCESSING",
  thinking: "THINKING",
  speaking: "SPEAKING",
  executing: "EXECUTING TASK",
  error: "ERROR",
};

/** Hologram tint per JARVIS state (hex — THREE materials). */
const STATE_HEX: Record<JarvisStatus, string> = {
  idle: "#22d3ee", // overridden per theme below
  listening: "#34d399",
  processing: "#fbbf24",
  thinking: "#a78bfa",
  speaking: "#38bdf8",
  executing: "#fb923c",
  error: "#f87171",
};

/** 3D-hologram idle tint per interface theme (semantic states stay fixed). */
const IDLE_HEX: Record<string, string> = {
  classic: "#22d3ee",
  workshop: "#fbbf24",
  tower: "#a5c4e1",
  ultron: "#fb7185",
};

/**
 * Error boundary: if WebGL is unavailable (or the renderer fails), the
 * panel falls back to the classic 2D reactor HUD.
 */
class HologramBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

const MAX_PITCH = 0.6;

/**
 * The 3D JARVIS hologram panel: a hologram "planet" orb recreated from the
 * uploaded reference — chaotic amber debris shell, tilted inner wireframe
 * sphere with spiral trails, white-hot nucleus, edge-on elliptical orbits
 * and amber HUD bars. Rotate with your tracked hand or by dragging.
 *
 * The three amber HUD bars are live instruments (recreated from the
 * reference image, then given real meaning):
 *  - top long bar   → gesture hold progress meter,
 *  - left stub bar  → hologram zoom gauge,
 *  - bottom-right cluster → state LEDs (camera / voice / spin).
 */
export function JarvisHologram() {
  const status = useJarvis((s) => s.status);
  const theme = useJarvisTheme();
  const color = status === "idle" ? IDLE_HEX[theme] ?? STATE_HEX.idle : STATE_HEX[status];
  const active = status !== "idle" && status !== "error";
  const holdProgress = useJarvis((s) => s.hands.holdProgress);
  const cameraOn = useJarvis((s) => s.hands.camera === "on");
  const voiceOn = useJarvis((s) => s.settings.speechEnabled === "true");
  const dragRef = useRef<DragState>({ touched: false, dragging: false, yaw: 0, pitch: 0, lastX: 0, lastY: 0 });

  // holoControl is plain module state (no re-renders at 30fps) — poll it
  // cheaply for the zoom gauge and spin LED.
  const [zoom, setZoom] = useState(1);
  const [spinOn, setSpinOn] = useState(true);
  useEffect(() => {
    const id = window.setInterval(() => {
      setZoom(holoControl.zoom);
      setSpinOn(holoControl.spin);
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  const zoomFraction = Math.min(
    1,
    Math.max(0, (zoom - HOLO_ZOOM_MIN) / (HOLO_ZOOM_MAX - HOLO_ZOOM_MIN))
  );

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    d.dragging = true;
    d.touched = true;
    d.lastX = e.clientX;
    d.lastY = e.clientY;
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.dragging) return;
    d.yaw += (e.clientX - d.lastX) * 0.012;
    d.pitch = THREE.MathUtils.clamp(d.pitch + (e.clientY - d.lastY) * 0.007, -MAX_PITCH, MAX_PITCH);
    d.lastX = e.clientX;
    d.lastY = e.clientY;
  };
  const onPointerUp = () => {
    dragRef.current.dragging = false;
  };

  return (
    <div className="relative flex w-full flex-col items-center select-none" aria-label={`JARVIS hologram: ${STATE_LABELS[status]}`}>
      <div
        className="holo-panel relative flex h-[340px] w-full items-center justify-center rounded-xl border border-[var(--holo-bar)]/15 bg-black/25 sm:h-[460px] lg:h-[520px]"
        style={{ touchAction: "none", cursor: "grab" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        role="img"
        aria-label="Interactive 3D JARVIS hologram — rotate with your tracked hand or by dragging"
      >
        <HologramBoundary fallback={<JarvisCore />}>
          <Canvas
            dpr={[1, 1.5]}
            camera={{ position: [0, 0.05, 3.4], fov: 42 }}
            gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true }}
            style={{ background: "transparent" }}
            onCreated={({ gl }) => registerHoloCanvas(gl.domElement)}
          >
            <JarvisOrb color={color} theme={theme} dragRef={dragRef} pulsing={active} />
            {/* Heavy amber glow bleed — the reference's defining look. */}
            <EffectComposer multisampling={0}>
              <Bloom intensity={0.75} luminanceThreshold={0.35} luminanceSmoothing={0.6} mipmapBlur radius={0.5} />
            </EffectComposer>
          </Canvas>
        </HologramBoundary>

        {/* amber HUD bars — recreated from the reference image, now live:
            TOP BAR = gesture hold progress meter. */}
        <div
          className="pointer-events-none absolute left-0 top-[8%] h-[5px] w-[62%]"
          aria-hidden="true"
        >
          {/* base rail */}
          <div className="h-full w-full bg-[var(--holo-bar)]/80" style={{ boxShadow: "0 0 6px color-mix(in srgb, var(--holo-bar-bright) 45%, transparent)" }} />
          {/* hold-progress fill (bright) */}
          <div
            className="absolute inset-y-0 left-0 bg-[var(--holo-bar-bright)]/95 transition-[width] duration-100"
            style={{ width: `${Math.round(holdProgress * 100)}%` }}
          />
          {/* bright left end */}
          <div className="absolute inset-y-0 left-0 w-[8%] bg-[var(--holo-bar-bright)]/95" />
          {/* segment breaks over the fill */}
          <div className="absolute inset-y-0 left-[26%] w-[4%] bg-black/70" />
          <div className="absolute inset-y-0 left-[27%] w-[3%] bg-[var(--holo-bar-dim)]/70" />
          <div className="absolute inset-y-0 left-[58%] w-[5%] bg-black/60" />
          <div className="absolute inset-y-0 left-[72%] w-[2px] bg-[var(--holo-bar-bright)]/70" />
        </div>

        {/* LEFT BAR = hologram zoom gauge (fill tracks zoom). */}
        <div
          className="pointer-events-none absolute left-0 top-[30%] h-[3px] w-[20%] bg-[var(--holo-bar-dim)]/60"
          aria-hidden="true"
        >
          <div
            className="h-full bg-[var(--holo-bar)] transition-[width] duration-150"
            style={{
              width: `${Math.max(6, Math.round(zoomFraction * 100))}%`,
              boxShadow: "0 0 4px color-mix(in srgb, var(--holo-bar-bright) 30%, transparent)",
            }}
          />
        </div>

        {/* BOTTOM-RIGHT CLUSTER = state LEDs: camera / voice / auto-spin. */}
        <div className="pointer-events-none absolute bottom-2 right-2 flex items-end gap-1.5" aria-hidden="true">
          <span title="Gesture camera" className={cameraOn ? "text-[var(--holo-bar-bright)]" : "text-[var(--holo-led-off)]"}>
            <svg width="12" height="9" viewBox="0 0 12 9" fill="currentColor" aria-hidden="true">
              <rect x="0" y="0" width="12" height="3" />
            </svg>
          </span>
          <span title="Voice" className={voiceOn ? "text-[var(--holo-bar-bright)]" : "text-[var(--holo-led-off)]"}>
            <svg width="12" height="9" viewBox="0 0 12 9" fill="currentColor" aria-hidden="true">
              <rect x="0" y="2" width="7" height="3" />
            </svg>
          </span>
          <span title="Auto-spin" className={spinOn ? "text-[var(--holo-bar-bright)]" : "text-[var(--holo-led-off)]"}>
            <svg width="12" height="9" viewBox="0 0 12 9" fill="currentColor" aria-hidden="true">
              <rect x="0" y="4" width="10" height="3" />
            </svg>
          </span>
          <span className="ml-0.5 w-[2px] bg-[var(--holo-led-off)]" style={{ height: 12 }} />
        </div>
        <span className="sr-only">
          HUD meters: gesture hold progress {Math.round(holdProgress * 100)}%, zoom {Math.round(zoomFraction * 100)}%,
          camera {cameraOn ? "on" : "off"}, voice {voiceOn ? "on" : "muted"}, auto-spin {spinOn ? "on" : "off"}.
        </span>

        {/* corner HUD ticks */}
        <div className="pointer-events-none absolute left-2 top-2 hud-text text-[9px] text-[var(--holo-bar-bright)]/50">JVS ORBSCAN</div>
        <div className="pointer-events-none absolute right-2 top-2 hud-text text-[9px] text-[var(--holo-bar-bright)]/40">HOLO v3</div>
      </div>

      {/* state label */}
      <div className="mt-3 flex items-center gap-3">
        <span
          className={`h-2 w-2 rounded-full ${active || status === "error" ? "core-active" : "core-pulse"}`}
          style={{ background: color, boxShadow: `0 0 10px 2px ${color}` }}
        />
        <span className="hud-text text-xs font-medium sm:text-sm" style={{ color }}>
          {STATE_LABELS[status]}
        </span>
      </div>
    </div>
  );
}
