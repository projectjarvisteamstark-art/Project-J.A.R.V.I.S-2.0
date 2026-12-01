"use client";

/**
 * Hand-gesture recognition for hands-free JARVIS control.
 *
 * Input: MediaPipe HandLandmarker normalized landmarks (21 points per
 * hand, coordinates 0..1 relative to the camera frame). Output: a
 * discrete gesture id, plus a hold-tracker that only fires an action
 * after the gesture has been held steadily for a configured duration.
 */

export type GestureId =
  | "open_palm"
  | "fist"
  | "thumbs_up"
  | "thumbs_down"
  | "point"
  | "peace"
  | "pinch"
  | "three"
  | "rock"
  | "shaka"
  | "l_shape";

export interface Landmark {
  x: number;
  y: number;
  z: number;
}

// MediaPipe hand landmark indices
const WRIST = 0;
const THUMB_TIP = 4;
const THUMB_IP = 3;
const INDEX_MCP = 5;
const INDEX_PIP = 6;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;
const MIDDLE_PIP = 10;
const MIDDLE_TIP = 12;
const RING_PIP = 14;
const RING_TIP = 16;
const PINKY_PIP = 18;
const PINKY_TIP = 20;

function dist2(a: Landmark, b: Landmark): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Classify one hand's landmarks into a gesture (or null when unclear).
 * Heuristics are scale-normalized by the hand size (wrist → middle MCP),
 * so distance from the camera does not matter.
 */
export function classifyGesture(lm: Landmark[]): GestureId | null {
  if (lm.length < 21) return null;

  const wrist = lm[WRIST];
  const handScale = Math.max(0.05, dist2(wrist, lm[MIDDLE_MCP]));

  // Finger extension: fingertip meaningfully further from the wrist than
  // the PIP joint means the finger is extended.
  const extended = (pip: number, tip: number) =>
    dist2(wrist, lm[tip]) > dist2(wrist, lm[pip]) * 1.08;

  const indexExt = extended(INDEX_PIP, INDEX_TIP);
  const middleExt = extended(MIDDLE_PIP, MIDDLE_TIP);
  const ringExt = extended(RING_PIP, RING_TIP);
  const pinkyExt = extended(PINKY_PIP, PINKY_TIP);
  const fingerCount = [indexExt, middleExt, ringExt, pinkyExt].filter(Boolean).length;

  // Thumb: far from the index knuckle when extended, close when folded in.
  const thumbExt = dist2(lm[THUMB_TIP], lm[INDEX_MCP]) / handScale > 0.75;
  // Pinch: thumb tip and index tip close together (scaled).
  const pinchDist = dist2(lm[THUMB_TIP], lm[INDEX_TIP]) / handScale;
  // Pinch: tips together AND the remaining fingers mostly extended
  // (a classic "droid control" pinch), so a closed fist with the thumb
  // resting on the index does not false-trigger.
  if (pinchDist < 0.55 && [middleExt, ringExt, pinkyExt].filter(Boolean).length >= 2) {
    return "pinch";
  }

  // Thumbs up / down: only the thumb extended, pointing clearly up or
  // down. Sideways thumb-only poses stay ambiguous (null).
  if (thumbExt && fingerCount === 0) {
    const thumbTip = lm[THUMB_TIP].y;
    if (thumbTip < lm[THUMB_IP].y && thumbTip < wrist.y - 0.08) return "thumbs_up";
    if (thumbTip > lm[THUMB_IP].y && thumbTip > wrist.y + 0.08) return "thumbs_down";
    return null;
  }

  // Open palm: at least three of the four fingers extended. The thumb
  // is deliberately ignored here — with the back of the hand to the
  // camera (a natural "hold your hand up" pose) the thumb is folded,
  // sideways, or simply not separable from the palm by these
  // heuristics, and requiring it made real open palms classify as null.
  if (fingerCount >= 3) {
    return "open_palm";
  }

  // Rock (devil horns): index + pinky only, middle and ring folded.
  // Checked before shaka — both extend the pinky, but only the rock
  // sign has the index up.
  if (indexExt && pinkyExt && !middleExt && !ringExt) {
    return "rock";
  }

  // Shaka (call me): thumb + pinky only — everything else folded.
  if (thumbExt && pinkyExt && !indexExt && !middleExt && !ringExt) {
    return "shaka";
  }

  // L-shape / "finger gun": thumb AND index extended, other three folded.
  // Checked before plain point — a strict point must tuck the thumb, so a
  // loose-thumb point never steals the view-cycle action.
  if (thumbExt && indexExt && !middleExt && !ringExt && !pinkyExt) {
    return "l_shape";
  }

  // Point: index only.
  if (indexExt && fingerCount === 1) {
    return "point";
  }

  // Peace: index + middle only.
  if (indexExt && middleExt && fingerCount === 2) {
    return "peace";
  }

  // Fist: nothing extended, thumb folded toward the palm.
  if (fingerCount === 0 && !thumbExt) {
    return "fist";
  }

  return null;
}

/** Result of one tracker update. */
export interface TrackerUpdate {
  /** Gesture that crossed the hold threshold this frame (fires action). */
  fired: GestureId | null;
  /** 0..1 hold progress for the pending gesture (for the HUD ring). */
  progress: number;
}

/**
 * Turns raw per-frame gesture ids into stable action triggers:
 * a gesture must be held continuously for holdMs before it fires,
 * and after firing the tracker ignores everything for cooldownMs
 * (so one deliberate gesture cannot machine-gun repeat actions).
 */
export class GestureActionTracker {
  private current: GestureId | null = null;
  private since = 0;
  private lastFiredAt = -Infinity;

  constructor(
    private holdMs = 600,
    private cooldownMs = 1600
  ) {}

  update(now: number, gesture: GestureId | null): TrackerUpdate {
    if (gesture !== this.current) {
      this.current = gesture;
      this.since = now;
    }
    if (!gesture) return { fired: null, progress: 0 };

    const held = now - this.since;
    if (held >= this.holdMs && now - this.lastFiredAt > this.cooldownMs) {
      this.lastFiredAt = now;
      // Reset hold so holding the same gesture does not re-fire endlessly;
      // the user must relax the hand and form it again.
      this.since = now + Number.MAX_SAFE_INTEGER;
      this.current = null;
      return { fired: gesture, progress: 0 };
    }
    return { fired: null, progress: Math.min(1, held / this.holdMs) };
  }

  /** Abort any in-flight hold — used when a motion gesture just fired,
   *  so a lingering open palm does not immediately fire its static
   *  action afterwards. */
  reset(): void {
    this.current = null;
    this.since = 0;
  }
}

/** Human labels for the HUD legend. */
export const GESTURE_LABELS: Record<GestureId, string> = {
  open_palm: "Open palm",
  fist: "Fist",
  thumbs_up: "Thumbs up",
  thumbs_down: "Thumbs down",
  point: "Point (index)",
  peace: "Two fingers",
  pinch: "Pinch",
  three: "Three fingers",
  rock: "Rock (index + pinky)",
  shaka: "Shaka (thumb + pinky)",
  l_shape: "L-shape (thumb + index)",
};

/**
 * Actions bound to each gesture (shown in the HUD legend). Hologram
 * controls manipulate the 3D model directly — no AI prompt involved.
 */
export const GESTURE_ACTIONS: Record<GestureId, string> = {
  open_palm: "START LISTENING",
  fist: "SILENCE / STOP",
  thumbs_up: "NEW SESSION",
  thumbs_down: "RESET HOLOGRAM",
  point: "POINT TO ROTATE",
  peace: "TOGGLE SYSTEM VIEW",
  pinch: "MUTE / UNMUTE VOICE",
  three: "ZOOM IN",
  rock: "ZOOM OUT",
  shaka: "AUTO-SPIN ON/OFF",
  l_shape: "CYCLE VIEW",
};

/** MediaPipe hand connections (for drawing the landmark skeleton). */
export const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];
