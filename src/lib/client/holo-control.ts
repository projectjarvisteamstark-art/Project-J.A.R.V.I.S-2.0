"use client";

/**
 * Direct gesture-control state for the 3D hologram, written by the
 * hands-control loop and read by the hologram render loop. Module-scope
 * mutable state (not a React store) so 30fps gesture updates never
 * trigger re-renders.
 *
 * This is the "no prompt needed" control surface: gestures manipulate
 * the hologram directly — rotate, zoom, spin, reset — without sending
 * anything to the JARVIS AI.
 */

/** Zoom clamps (1 = the default hologram size). */
export const HOLO_ZOOM_MIN = 0.55;
export const HOLO_ZOOM_MAX = 1.9;

/** Pitch clamp for point-steer rotation (radians). */
export const HOLO_PITCH_MAX = 1.1;

/** Idle showcase spin speed clamps (multiplier on the base spin rate). */
export const HOLO_SPIN_MIN = 0.1;
export const HOLO_SPIN_MAX = 5;

export const holoControl = {
  /** Pending yaw/pitch deltas (radians), consumed by the render loop. */
  yawDelta: 0,
  pitchDelta: 0,
  /** True while the point gesture is actively steering the hologram. */
  pointing: false,
  /** Multiplicative zoom target (1 = default size). */
  zoom: 1,
  /** Idle showcase spin enabled. */
  spin: true,
  /** Idle showcase spin speed multiplier (1 = default rate). */
  spinSpeed: 1,
  /** Monotonic counter bumped on reset so the render loop can snap. */
  revision: 0,
};

/** Queue a fine rotation delta ("point and steer" mode). */
export function addHoloRotation(dyaw: number, dpitch: number): void {
  holoControl.yawDelta += dyaw;
  holoControl.pitchDelta += dpitch;
}

/** Multiplicative zoom step, clamped to the safe range. */
export function zoomHologram(factor: number): void {
  holoControl.zoom = Math.min(HOLO_ZOOM_MAX, Math.max(HOLO_ZOOM_MIN, holoControl.zoom * factor));
}

/** Toggle the idle showcase spin. */
export function toggleHoloSpin(): void {
  holoControl.spin = !holoControl.spin;
}

/** Step the idle spin speed up/down, clamped (circle gestures). */
export function stepHoloSpinSpeed(factor: number): void {
  holoControl.spinSpeed = Math.min(HOLO_SPIN_MAX, Math.max(HOLO_SPIN_MIN, holoControl.spinSpeed * factor));
}

/** Re-center the hologram: clear rotation, restore zoom and auto-spin. */
export function resetHologram(): void {
  holoControl.yawDelta = 0;
  holoControl.pitchDelta = 0;
  holoControl.pointing = false;
  holoControl.zoom = 1;
  holoControl.spin = true;
  holoControl.spinSpeed = 1;
  holoControl.revision += 1;
}

/* ---------------------------------------------------- hologram snapshot */

/** The 3D canvas backing the hologram (registered by JarvisHologram). */
let holoCanvas: HTMLCanvasElement | null = null;

/** Register/unregister the hologram WebGL canvas for snapshot capture. */
export function registerHoloCanvas(canvas: HTMLCanvasElement | null): void {
  holoCanvas = canvas;
}

/**
 * Capture the current hologram frame as a PNG download (two-palms
 * gesture). The canvas is rendered with preserveDrawingBuffer so the
 * buffer is still valid outside the render loop.
 *
 * @returns true when a snapshot was actually saved.
 */
export function captureHologram(): boolean {
  if (!holoCanvas || typeof document === "undefined") return false;
  try {
    const url = holoCanvas.toDataURL("image/png");
    const link = document.createElement("a");
    link.href = url;
    link.download = `jarvis-hologram-${new Date().toISOString().replace(/[:.]/g, "-")}.png`;
    link.click();
    return true;
  } catch {
    return false;
  }
}
