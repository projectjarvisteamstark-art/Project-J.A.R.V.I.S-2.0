"use client";

/**
 * Live hand-pointer state for the 3D hologram rotation, written by the
 * MediaPipe hands-control loop and read by the hologram render loop.
 * Module-scope mutable state (not a React store) so 30fps palm updates
 * never trigger re-renders.
 *
 * Coordinates are raw normalized camera-frame values (0..1, origin at the
 * top-left of the un-mirrored camera image).
 */

export const handPointer = {
  /** True while a hand is currently tracked. */
  active: false,
  /** Raw camera-frame x (0..1). */
  x: 0.5,
  /** Raw camera-frame y (0..1). */
  y: 0.5,
  /** Timestamp of the last update (ms). */
  at: 0,
};

/** Max age before a stale pointer stops driving rotation (ms). */
const POINTER_STALE_MS = 600;

export function setHandPointer(active: boolean, x: number, y: number): void {
  handPointer.active = active;
  handPointer.x = x;
  handPointer.y = y;
  handPointer.at = Date.now();
}

/** True when the pointer is fresh and active. */
export function handPointerLive(): boolean {
  return handPointer.active && Date.now() - handPointer.at < POINTER_STALE_MS;
}
