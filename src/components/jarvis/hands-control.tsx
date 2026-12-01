"use client";

import { useCallback, useEffect, useRef } from "react";
import { AlertTriangle, Hand, Loader2, Video, VideoOff, X, Zap } from "lucide-react";
import { useJarvis } from "@/hooks/jarvis/use-jarvis";
import {
  classifyGesture,
  GESTURE_ACTIONS,
  GESTURE_LABELS,
  GestureActionTracker,
  HAND_CONNECTIONS,
  type Landmark,
} from "@/lib/client/gestures";
import { MotionTracker, MOTION_ACTIONS, MOTION_LABELS } from "@/lib/client/dynamic-gestures";
import { setHandPointer } from "@/lib/client/hand-rotation";
import { addHoloRotation, holoControl, zoomHologram } from "@/lib/client/holo-control";
import { cn } from "@/lib/utils";

/**
 * Hands-free JARVIS control: live webcam feed with MediaPipe hand
 * landmarks rendered as a HUD overlay, gesture classification and
 * hold-to-fire actions. All inference runs fully client-side — no
 * camera frames ever leave the browser.
 *
 * Three gesture vocabularies are recognized:
 *  1. static poses (held ~600ms to fire),
 *  2. motion gestures — swipes, pushes, traced circles (trajectory),
 *  3. two-hand gestures — pinch-and-spread zoom and palms-snapshot.
 *
 * Failure handling is explicit: every stage (camera, model load,
 * per-frame detection) surfaces a human-readable status instead of
 * silently reverting to the idle panel.
 */

type LandmarkerLike = {
  detectForVideo: (
    video: HTMLVideoElement,
    timestamp: number
  ) => { landmarks: Landmark[][] };
  close: () => void;
};

/** Map a getUserMedia failure to an actionable message. */
function describeCameraError(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera blocked by permissions. Allow camera access for this page and retry — if you are viewing an embedded preview, open the app in its own browser tab first.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No camera detected on this device.";
  }
  if (name === "NotReadableError") {
    return "Camera is in use by another application.";
  }
  return `Camera unavailable${error instanceof Error && error.message ? `: ${error.message}` : ""}`;
}

// Consecutive failed detectForVideo calls before we consider the
// runtime landmarker broken and try rebuilding on CPU (~0.5s @ 30fps).
const DETECT_FAILURE_LIMIT = 15;

/** Two-hand hold-to-fire tuning (palms-snapshot). */
const TWO_PALMS_HOLD_MS = 900;
const TWO_PALMS_COOLDOWN_MS = 3200;

/** Midpoint of the thumb/index pinch on one hand. */
function pinchPoint(lm: Landmark[]): { x: number; y: number } {
  return { x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 };
}

export function HandsControl() {
  const hands = useJarvis((s) => s.hands);
  const setHands = useJarvis((s) => s.setHands);
  const runGestureAction = useJarvis((s) => s.runGestureAction);
  const runMotionAction = useJarvis((s) => s.runMotionAction);
  const runTwoHandAction = useJarvis((s) => s.runTwoHandAction);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<LandmarkerLike | null>(null);
  const rafRef = useRef(0);
  const trackerRef = useRef(new GestureActionTracker(600, 1600));
  const motionRef = useRef(new MotionTracker());
  const lastVideoTimeRef = useRef(-1);
  const runningRef = useRef(false);
  const detectFailuresRef = useRef(0);
  const cpuFallbackUsedRef = useRef(false);
  const visionRef = useRef<typeof import("@mediapipe/tasks-vision") | null>(null);
  /** Previous palm center — reference frame for point-to-rotate deltas. */
  const prevPalmRef = useRef<{ x: number; y: number } | null>(null);
  /** Previous two-hand pinch-spread distance (continuous zoom). */
  const prevSpreadRef = useRef<number | null>(null);
  /** Two-palms hold tracking (fire → snapshot). */
  const dualSinceRef = useRef<number | null>(null);
  const dualLastFiredRef = useRef(-Infinity);

  const stop = useCallback(() => {
    runningRef.current = false;
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    landmarkerRef.current?.close();
    landmarkerRef.current = null;
    lastVideoTimeRef.current = -1;
    detectFailuresRef.current = 0;
    cpuFallbackUsedRef.current = false;
    prevPalmRef.current = null;
    prevSpreadRef.current = null;
    dualSinceRef.current = null;
    motionRef.current.clear();
    holoControl.pointing = false;
    setHandPointer(false, 0.5, 0.5);
    setHands({
      camera: "off",
      cameraError: null,
      handSeen: false,
      gesture: null,
      dual: null,
      holdProgress: 0,
    });
  }, [setHands]);

  const drawOverlay = useCallback((allHands: Landmark[][]) => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    const w = video.videoWidth || 320;
    const h = video.videoHeight || 240;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    if (allHands.length === 0) return;
    // Mirror to match the mirrored video element.
    ctx.save();
    ctx.translate(w, 0);
    ctx.scale(-1, 1);

    for (const landmarks of allHands) {
      if (landmarks.length < 21) continue;
      ctx.strokeStyle = "rgba(34, 211, 238, 0.85)";
      ctx.lineWidth = 2;
      for (const [a, b] of HAND_CONNECTIONS) {
        const p1 = landmarks[a];
        const p2 = landmarks[b];
        if (!p1 || !p2) continue;
        ctx.beginPath();
        ctx.moveTo(p1.x * w, p1.y * h);
        ctx.lineTo(p2.x * w, p2.y * h);
        ctx.stroke();
      }
      for (const p of landmarks) {
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(103, 232, 249, 0.95)";
        ctx.fill();
      }
      // Pinch points glow when the hand is pinching (pinch-spread UX).
      if (classifyGesture(landmarks) === "pinch") {
        const pp = pinchPoint(landmarks);
        ctx.beginPath();
        ctx.arc(pp.x * w, pp.y * h, 7, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(251, 191, 36, 0.9)";
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
    }
    ctx.restore();
  }, []);

  /** Rebuild the landmarker on the CPU delegate at runtime — the GPU
   *  delegate is the usual culprit when per-frame detection starts
   *  throwing (sandboxed/iframed WebGL contexts). */
  const rebuildLandmarkerOnCpu = useCallback(async (): Promise<boolean> => {
    const vision = visionRef.current;
    if (!vision) return false;
    try {
      landmarkerRef.current?.close();
      landmarkerRef.current = null;
      const fileset = await vision.FilesetResolver.forVisionTasks("/mediapipe/wasm");
      const landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: "/models/hand_landmarker.task", delegate: "CPU" },
        runningMode: "VIDEO",
        numHands: 2,
      });
      landmarkerRef.current = landmarker as unknown as LandmarkerLike;
      cpuFallbackUsedRef.current = true;
      lastVideoTimeRef.current = -1;
      return true;
    } catch {
      return false;
    }
  }, []);

  const loop = useCallback(() => {
    if (!runningRef.current) return;
    const video = videoRef.current;
    const landmarker = landmarkerRef.current;
    if (!video || !landmarker || video.readyState < 2) {
      rafRef.current = requestAnimationFrame(loop);
      return;
    }

    // MediaPipe requires monotonically increasing timestamps and a new
    // frame each call — only detect when the video actually advanced.
    if (video.currentTime !== lastVideoTimeRef.current) {
      lastVideoTimeRef.current = video.currentTime;
      try {
        const result = landmarker.detectForVideo(video, performance.now());
        detectFailuresRef.current = 0;
        const now = performance.now();
        const seen = (result.landmarks ?? []).filter((l) => l.length >= 21);
        drawOverlay(seen);

        if (seen.length >= 2) {
          // ------------------------------------------------ two hands
          const g1 = classifyGesture(seen[0]);
          const g2 = classifyGesture(seen[1]);
          const palm1 = {
            x: (seen[0][0].x + seen[0][5].x + seen[0][9].x + seen[0][17].x) / 4,
            y: (seen[0][0].y + seen[0][5].y + seen[0][9].y + seen[0][17].y) / 4,
          };
          const palm2 = {
            x: (seen[1][0].x + seen[1][5].x + seen[1][9].x + seen[1][17].x) / 4,
            y: (seen[1][0].y + seen[1][5].y + seen[1][9].y + seen[1][17].y) / 4,
          };
          holoControl.pointing = false;
          prevPalmRef.current = null;
          motionRef.current.clear();
          trackerRef.current.reset();
          setHandPointer(false, 0.5, 0.5);

          if (g1 === "pinch" && g2 === "pinch") {
            // Pinch-and-spread: continuous zoom by hand separation.
            const p1 = pinchPoint(seen[0]);
            const p2 = pinchPoint(seen[1]);
            const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
            const prev = prevSpreadRef.current;
            if (prev && d > 0.03 && Math.abs(d / prev - 1) > 0.012) {
              // Hands apart → zoom in; together → zoom out.
              zoomHologram(Math.min(1.05, Math.max(0.95, d / prev)));
            }
            prevSpreadRef.current = d;
            dualSinceRef.current = null;
            const prevStore = useJarvis.getState().hands;
            if (prevStore.dual !== "pinch_spread") {
              setHands({ handSeen: true, gesture: null, dual: "pinch_spread", holdProgress: 0 });
            }
          } else if (g1 === "open_palm" && g2 === "open_palm") {
            // Two palms held — snapshot capture after a short hold.
            prevSpreadRef.current = null;
            if (dualSinceRef.current === null) dualSinceRef.current = now;
            const held = now - dualSinceRef.current;
            const progress = Math.min(1, held / TWO_PALMS_HOLD_MS);
            if (
              held >= TWO_PALMS_HOLD_MS &&
              now - dualLastFiredRef.current > TWO_PALMS_COOLDOWN_MS
            ) {
              dualLastFiredRef.current = now;
              dualSinceRef.current = now + Number.MAX_SAFE_INTEGER;
              runTwoHandAction("two_palms");
              setHands({ handSeen: true, gesture: null, dual: "two_palms", holdProgress: 0 });
            } else {
              const rounded = Math.round(progress * 20) / 20;
              const prevStore = useJarvis.getState().hands;
              if (
                prevStore.dual !== "two_palms" ||
                Math.abs(prevStore.holdProgress - rounded) >= 0.05
              ) {
                setHands({ handSeen: true, gesture: null, dual: "two_palms", holdProgress: rounded });
              }
            }
          } else {
            // Two hands but not a known combo — park the HUD.
            prevSpreadRef.current = null;
            dualSinceRef.current = null;
            const prevStore = useJarvis.getState().hands;
            if (prevStore.dual !== null || prevStore.gesture !== null || !prevStore.handSeen) {
              setHands({ handSeen: true, gesture: null, dual: null, holdProgress: 0 });
            }
          }
        } else if (seen.length === 1) {
          // ------------------------------------------------ one hand
          const hand = seen[0];
          const gesture = classifyGesture(hand);
          prevSpreadRef.current = null;
          dualSinceRef.current = null;
          // Palm-center feed for hologram control (module state — no
          // re-render at 30fps).
          const palmX = (hand[0].x + hand[5].x + hand[9].x + hand[17].x) / 4;
          const palmY = (hand[0].y + hand[5].y + hand[9].y + hand[17].y) / 4;
          // Hand scale proxy: wrist → middle MCP (depth/push gestures).
          const scale = Math.hypot(hand[0].x - hand[9].x, hand[0].y - hand[9].y);

          // Motion gestures (trajectory-based) run alongside the pose.
          const motion = motionRef.current.update(now, gesture, palmX, palmY, scale);
          if (motion) {
            runMotionAction(motion);
            trackerRef.current.reset();
          }

          if (gesture === "point") {
            // Point-to-rotate: the hologram is steered by palm movement
            // deltas directly (screen-mirrored), bypassing the absolute
            // palm mapping. No camera-frame pointer is fed so the
            // hologram holds its heading between deltas.
            holoControl.pointing = true;
            const prev = prevPalmRef.current;
            if (prev) {
              // Screen x is mirrored (screenX = 1 - x), so a rightward
              // screen motion is a decreasing raw x.
              addHoloRotation((prev.x - palmX) * 5.0, (palmY - prev.y) * 2.5);
            }
            prevPalmRef.current = { x: palmX, y: palmY };
          } else {
            holoControl.pointing = false;
            prevPalmRef.current = null;
            setHandPointer(true, palmX, palmY);
          }
          const { fired, progress } = trackerRef.current.update(now, gesture);
          // Throttle store updates: only meaningful changes re-render.
          const rounded = Math.round(progress * 20) / 20;
          const prev = useJarvis.getState().hands;
          if (prev.gesture !== gesture || Math.abs(prev.holdProgress - rounded) >= 0.05) {
            setHands({ handSeen: true, gesture, dual: null, holdProgress: rounded });
          }
          // Pointing is continuous control, not a fired action.
          if (fired && fired !== "point") runGestureAction(fired);
        } else {
          // ------------------------------------------------ no hand
          holoControl.pointing = false;
          prevPalmRef.current = null;
          prevSpreadRef.current = null;
          dualSinceRef.current = null;
          motionRef.current.clear();
          setHandPointer(false, 0.5, 0.5);
          const prev = useJarvis.getState().hands;
          if (prev.gesture !== null || prev.dual !== null || prev.holdProgress !== 0 || !prev.handSeen) {
            setHands({ handSeen: false, gesture: null, dual: null, holdProgress: 0 });
          }
        }
      } catch {
        // A dropped frame or timestamp hiccup is normal, but a streak
        // means the runtime delegate (often GPU in sandboxed WebGL) is
        // broken — rebuild once on CPU before giving up.
        detectFailuresRef.current += 1;
        if (detectFailuresRef.current >= DETECT_FAILURE_LIMIT && !cpuFallbackUsedRef.current) {
          detectFailuresRef.current = 0;
          void rebuildLandmarkerOnCpu().then((ok) => {
            if (!ok) {
              runningRef.current = false;
              setHands({
                camera: "error",
                cameraError: "Gesture model failed at runtime. Try stopping and starting again.",
              });
            }
          });
        }
      }
    }
    rafRef.current = requestAnimationFrame(loop);
  }, [drawOverlay, rebuildLandmarkerOnCpu, runGestureAction, runMotionAction, runTwoHandAction, setHands]);

  const start = useCallback(async () => {
    if (runningRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setHands({ camera: "unsupported", cameraError: null });
      return;
    }
    setHands({ camera: "starting", cameraError: null });

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
        audio: false,
      });
    } catch (error) {
      setHands({ camera: "denied", cameraError: describeCameraError(error) });
      return;
    }
    streamRef.current = stream;

    // Load the vision stack (WASM + model are vendored locally in /public).
    try {
      const vision = await import("@mediapipe/tasks-vision");
      visionRef.current = vision;
      const fileset = await vision.FilesetResolver.forVisionTasks("/mediapipe/wasm");
      let landmarker: LandmarkerLike;
      try {
        landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: "/models/hand_landmarker.task", delegate: "GPU" },
          runningMode: "VIDEO",
          numHands: 2,
        });
      } catch {
        // No WebGL available — CPU inference still works, just slightly heavier.
        landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: "/models/hand_landmarker.task", delegate: "CPU" },
          runningMode: "VIDEO",
          numHands: 2,
        });
        cpuFallbackUsedRef.current = true;
      }
      landmarkerRef.current = landmarker as unknown as LandmarkerLike;

      const video = videoRef.current;
      if (!video) throw new Error("video element unavailable");
      video.srcObject = stream;
      await video.play();

      runningRef.current = true;
      detectFailuresRef.current = 0;
      setHands({ camera: "on", cameraError: null });
      rafRef.current = requestAnimationFrame(loop);
    } catch (error) {
      console.warn("[hands-control] failed to start:", error);
      stream.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      const detail = error instanceof Error ? error.message : String(error);
      setHands({
        camera: "error",
        cameraError: `Gesture model failed to load: ${detail}. Check your connection and retry.`,
      });
    }
  }, [loop, setHands]);

  // Stop camera + detector when the component unmounts.
  useEffect(() => stop, [stop]);

  const staticEntries = Object.entries(GESTURE_LABELS) as Array<
    [keyof typeof GESTURE_LABELS, string]
  >;
  const motionEntries = Object.entries(MOTION_LABELS) as Array<
    [keyof typeof MOTION_LABELS, string]
  >;
  const recentAction = hands.lastAction && Date.now() - hands.lastActionAt < 4000;
  const isBlocked = hands.camera === "denied" || hands.camera === "unsupported" || hands.camera === "error";

  return (
    <div className="glass-panel scan-line rounded-xl p-4" aria-label="Hands control">
      <div className="mb-2 flex items-center justify-between">
        <div className="hud-text flex items-center gap-1.5 text-[10px] uppercase tracking-[0.25em] text-cyan-200/60">
          <Hand className="h-3.5 w-3.5 text-cyan-300" /> Hands-free control
        </div>
        {hands.camera === "on" ? (
          <button
            type="button"
            onClick={stop}
            aria-label="Stop hands control camera"
            className="hud-text flex items-center gap-1 rounded-full border border-red-300/30 bg-red-300/10 px-2.5 py-1 text-[10px] text-red-300 hover:bg-red-300/20"
          >
            <X className="h-3 w-3" /> STOP
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void start()}
            disabled={hands.camera === "starting"}
            aria-label="Start hands control camera"
            className="hud-text flex items-center gap-1 rounded-full border border-cyan-300/30 bg-cyan-300/10 px-2.5 py-1 text-[10px] text-cyan-200 hover:bg-cyan-300/20 disabled:opacity-50"
          >
            <Video className="h-3 w-3" /> {hands.camera === "starting" ? "STARTING…" : "START"}
          </button>
        )}
      </div>

      {/* camera viewport — the <video> element stays mounted in every
          state: start() assigns the stream to it before the store flips
          to "on", so mounting it only when "on" would always null the
          ref and abort the whole pipeline. */}
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg border border-cyan-300/15 bg-black/40">
        <video
          ref={videoRef}
          muted
          playsInline
          aria-hidden={hands.camera !== "on"}
          className={cn(
            "absolute inset-0 h-full w-full scale-x-[-1] object-cover",
            hands.camera === "on" ? "block" : "invisible"
          )}
        />
        {hands.camera === "on" && (
          <>
            <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />
            {/* gesture HUD */}
            <div className="absolute left-2 top-2 flex items-center gap-1.5">
              <span
                className={cn(
                  "hud-text rounded-full border px-2 py-0.5 text-[9px] backdrop-blur-sm",
                  hands.dual
                    ? "border-amber-300/40 bg-amber-300/20 text-amber-200"
                    : hands.gesture
                      ? "border-emerald-300/40 bg-emerald-300/20 text-emerald-200"
                      : "border-white/15 bg-black/40 text-slate-400"
                )}
              >
                {hands.dual === "pinch_spread"
                  ? "PINCH-SPREAD — MOVE HANDS TO ZOOM"
                  : hands.dual === "two_palms"
                    ? "TWO PALMS — HOLD TO CAPTURE"
                    : hands.gesture
                      ? GESTURE_LABELS[hands.gesture].toUpperCase()
                      : hands.handSeen
                        ? "HAND TRACKED — NO GESTURE"
                        : "NO HAND — HOLD IT UP"}
              </span>
            </div>
            {(hands.gesture || hands.dual === "two_palms") && hands.gesture !== "point" && (
              <div className="absolute inset-x-2 bottom-2">
                <div className="h-1 overflow-hidden rounded-full bg-black/50">
                  <div
                    className="h-full rounded-full bg-cyan-300 transition-[width] duration-100"
                    style={{ width: `${Math.round(hands.holdProgress * 100)}%` }}
                  />
                </div>
                <p className="hud-text mt-1 text-[9px] text-cyan-200/70">
                  HOLD FOR{" "}
                  {hands.dual === "two_palms"
                    ? "CAPTURE HOLOGRAM"
                    : hands.gesture
                      ? GESTURE_ACTIONS[hands.gesture]
                      : ""}
                </p>
              </div>
            )}
            {hands.gesture === "point" && (
              <div className="absolute inset-x-2 bottom-2">
                <p className="hud-text text-[9px] text-cyan-200/70">
                  MOVE HAND TO ROTATE THE HOLOGRAM
                </p>
              </div>
            )}
            {recentAction && (
              <div className="absolute inset-x-2 top-9 flex items-center gap-1.5">
                <span className="hud-text flex items-center gap-1 rounded-full border border-amber-300/40 bg-amber-300/20 px-2 py-0.5 text-[9px] text-amber-200 backdrop-blur-sm">
                  <Zap className="h-3 w-3" /> {hands.lastAction}
                </span>
              </div>
            )}
          </>
        )}
        {hands.camera === "starting" && (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-cyan-300" />
            <p className="hud-text text-xs text-cyan-200">
              Starting camera and loading the local gesture model…
            </p>
            <p className="text-[10px] text-slate-500">This can take a few seconds on first load.</p>
          </div>
        )}
        {isBlocked && (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
            <AlertTriangle className="h-6 w-6 text-amber-400" />
            <p className="text-xs text-slate-300">{hands.cameraError ?? "Camera unavailable."}</p>
            <button
              type="button"
              onClick={() => void start()}
              className="hud-text rounded-full border border-cyan-300/30 bg-cyan-300/10 px-3 py-1 text-[10px] text-cyan-200 hover:bg-cyan-300/20"
            >
              RETRY
            </button>
          </div>
        )}
        {hands.camera === "off" && (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
            <Hand className="h-6 w-6 text-cyan-300/50" />
            <p className="text-xs text-slate-400">
              Press START to enable gesture control. Camera frames are processed locally — nothing is uploaded.
            </p>
          </div>
        )}
      </div>

      {/* gesture legend — three vocabularies */}
      <div className="mt-2 max-h-64 space-y-2 overflow-y-auto pr-1">
        <p className="hud-text text-[9px] uppercase tracking-[0.2em] text-cyan-300/60">
          Static poses — hold to fire
        </p>
        <ul className="space-y-1">
          {staticEntries.map(([id, label]) => (
            <li key={id} className="flex items-center justify-between text-[10px]">
              <span className="text-slate-400">{label}</span>
              <span className="hud-text text-cyan-200/70">{GESTURE_ACTIONS[id]}</span>
            </li>
          ))}
        </ul>
        <p className="hud-text pt-1 text-[9px] uppercase tracking-[0.2em] text-amber-300/60">
          Motion — move your palm
        </p>
        <ul className="space-y-1">
          {motionEntries.map(([id, label]) => (
            <li key={id} className="flex items-center justify-between text-[10px]">
              <span className="text-slate-400">{label}</span>
              <span className="hud-text text-amber-200/70">{MOTION_ACTIONS[id]}</span>
            </li>
          ))}
        </ul>
        <p className="hud-text pt-1 text-[9px] uppercase tracking-[0.2em] text-emerald-300/60">
          Two hands
        </p>
        <ul className="space-y-1">
          <li className="flex items-center justify-between text-[10px]">
            <span className="text-slate-400">Both hands pinch, move apart/together</span>
            <span className="hud-text text-emerald-200/70">ZOOM IN / OUT</span>
          </li>
          <li className="flex items-center justify-between text-[10px]">
            <span className="text-slate-400">Both palms open, hold</span>
            <span className="hud-text text-emerald-200/70">CAPTURE HOLOGRAM</span>
          </li>
        </ul>
      </div>
    </div>
  );
}
