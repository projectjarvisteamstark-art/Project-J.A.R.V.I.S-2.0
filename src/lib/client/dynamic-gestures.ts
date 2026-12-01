"use client";

/**
 * Dynamic motion gestures: gestures defined by MOVEMENT rather than pose.
 *
 * While the static classifier (`gestures.ts`) watches the hand's shape,
 * this tracker watches the hand's trajectory — swipes, pushes toward the
 * camera, pull-backs and traced circles — all with the open palm raised.
 * It complements the static gestures with a different, faster control
 * vocabulary for JARVIS and the 3D hologram.
 */

import type { GestureId } from "./gestures";

/** Motion gestures recognized from the palm trajectory. */
export type MotionEventId =
  | "swipe_left"
  | "swipe_right"
  | "swipe_up"
  | "swipe_down"
  | "circle_cw"
  | "circle_ccw"
  | "push_in"
  | "pull_out";

/** Human labels for the HUD legend. */
export const MOTION_LABELS: Record<MotionEventId, string> = {
  swipe_left: "Swipe left (palm)",
  swipe_right: "Swipe right (palm)",
  swipe_up: "Swipe up (palm)",
  swipe_down: "Swipe down (palm)",
  circle_cw: "Trace circle CW (palm)",
  circle_ccw: "Trace circle CCW (palm)",
  push_in: "Push toward camera (palm)",
  pull_out: "Pull back (palm)",
};

/** Actions bound to each motion gesture. */
export const MOTION_ACTIONS: Record<MotionEventId, string> = {
  swipe_left: "PREVIOUS VIEW",
  swipe_right: "NEXT VIEW",
  swipe_up: "WAKE / START LISTENING",
  swipe_down: "DISMISS / SILENCE",
  circle_cw: "SPIN FASTER",
  circle_ccw: "SPIN SLOWER",
  push_in: "ZOOM IN",
  pull_out: "ZOOM OUT",
};

interface MotionFrame {
  /** performance.now() timestamp of the frame. */
  t: number;
  /** Palm center in RAW camera coords (0..1, un-mirrored). */
  x: number;
  y: number;
  /** Hand scale proxy: wrist → middle-MCP distance (bigger = closer). */
  s: number;
}

/** Minimum net displacement (fraction of camera width) for a swipe. */
const SWIPE_DX = 0.24;
/** Minimum net vertical displacement for a swipe. */
const SWIPE_DY = 0.22;
/** Dominance: the primary axis must lead by this factor. */
const SWIPE_DOMINANCE = 1.6;
/** Gesture window (ms) the movement must complete within. */
const SWIPE_WINDOW_MS = 380;
/** Cooldown after a fired motion (ms) — one wave, one action. */
const MOTION_COOLDOWN_MS = 850;
/** Hand-scale growth over the window that counts as a push. */
const PUSH_RATIO = 1.26;
/** Hand-scale shrink over the window that counts as a pull. */
const PULL_RATIO = 0.79;
/** Accumulated angle (radians) that completes a traced circle. */
const CIRCLE_ANGLE = 5.4;
/** Frames kept in the trajectory buffer (~0.5s at 30fps). */
const BUFFER_MAX = 18;

/**
 * Trajectory-based motion recognizer. Feed it one update per camera
 * frame (palm center + hand scale + current static gesture); it emits a
 * MotionEventId exactly when a movement pattern completes.
 *
 * Only open-palm frames are tracked: motion gestures deliberately use
 * the palm so the static hold-to-fire vocabulary stays undisturbed.
 */
export class MotionTracker {
  private frames: MotionFrame[] = [];
  private lastFiredAt = -Infinity;
  /** Accumulated signed angle around the trajectory's recent center. */
  private circleAccum = 0;
  private lastAngle: number | null = null;

  /**
   * @returns a fired motion id, or null this frame.
   */
  update(now: number, gesture: GestureId | null, x: number, y: number, scale: number): MotionEventId | null {
    if (now - this.lastFiredAt < MOTION_COOLDOWN_MS) {
      // Cooling down: keep draining the buffer so stale frames never
      // trigger a second action the instant the cooldown ends.
      this.push({ t: now, x, y, s: scale });
      this.trim(now);
      return null;
    }
    if (gesture !== "open_palm") {
      // Non-palm frames break any in-flight trajectory.
      this.clear();
      return null;
    }
    this.push({ t: now, x, y, s: scale });
    this.trim(now);
    if (this.frames.length < 4) return null;

    const oldest = this.frames[0];
    const newest = this.frames[this.frames.length - 1];
    const span = newest.t - oldest.t;
    // Movements must happen fast — a slow drift is navigation, not a
    // deliberate gesture.
    if (span < SWIPE_WINDOW_MS) return null;

    // --- circle first: a straight swipe nets ~zero signed angle, so
    // ordering here never steals swipes.
    const circle = this.detectCircle(newest);
    if (circle) {
      this.lastFiredAt = now;
      this.clear();
      return circle;
    }

    const dx = newest.x - oldest.x; // raw camera x (screen-mirrored)
    const dy = newest.y - oldest.y; // raw camera y (grows downward)
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);

    // --- swipe: dominant fast translation.
    if (ax > SWIPE_DX && ax > ay * SWIPE_DOMINANCE) {
      // Raw x is mirrored on screen: physically moving right makes
      // raw x DECREASE. Labels follow the user's physical direction.
      this.lastFiredAt = now;
      this.clear();
      return dx < 0 ? "swipe_right" : "swipe_left";
    }
    if (ay > SWIPE_DY && ay > ax * SWIPE_DOMINANCE) {
      this.lastFiredAt = now;
      this.clear();
      return dy < 0 ? "swipe_up" : "swipe_down";
    }

    // --- push / pull: hand scale change over the window.
    if (oldest.s > 0.04 && newest.s > 0.04) {
      const ratio = newest.s / oldest.s;
      if (ratio > PUSH_RATIO && ax < SWIPE_DX && ay < SWIPE_DY) {
        this.lastFiredAt = now;
        this.clear();
        return "push_in";
      }
      if (ratio < PULL_RATIO && ax < SWIPE_DX && ay < SWIPE_DY) {
        this.lastFiredAt = now;
        this.clear();
        return "pull_out";
      }
    }
    return null;
  }

  /** Drop all trajectory state (gesture changed / hand lost). */
  clear(): void {
    this.frames = [];
    this.circleAccum = 0;
    this.lastAngle = null;
  }

  private push(f: MotionFrame): void {
    this.frames.push(f);
    if (this.frames.length > BUFFER_MAX) this.frames.shift();
  }

  private trim(now: number): void {
    while (this.frames.length > 0 && now - this.frames[0].t > 900) this.frames.shift();
  }

  /**
   * Accumulate the signed angle swept around the trajectory centroid
   * and fire clockwise/counter-clockwise once a full circle completes.
   */
  private detectCircle(newest: MotionFrame): MotionEventId | null {
    if (this.frames.length < 8) return null;
    let cx = 0;
    let cy = 0;
    for (const f of this.frames) {
      cx += f.x;
      cy += f.y;
    }
    cx /= this.frames.length;
    cy /= this.frames.length;
    const vx = newest.x - cx;
    const vy = newest.y - cy;
    // Too close to the centroid — the angle is noise.
    if (Math.hypot(vx, vy) < 0.045) return null;
    const angle = Math.atan2(vy, vx);
    if (this.lastAngle !== null) {
      let d = angle - this.lastAngle;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      // Only smooth arcs count: a jerky reversal contributes nothing.
      if (Math.abs(d) < 1.2) this.circleAccum += d;
    }
    this.lastAngle = angle;
    if (Math.abs(this.circleAccum) >= CIRCLE_ANGLE) {
      // Raw camera x is mirrored; in screen space a raw-clockwise arc
      // reads counter-clockwise to the user. Label by user perception.
      const screenCw = this.circleAccum < 0;
      this.circleAccum = 0;
      this.lastAngle = null;
      return screenCw ? "circle_cw" : "circle_ccw";
    }
    return null;
  }
}
