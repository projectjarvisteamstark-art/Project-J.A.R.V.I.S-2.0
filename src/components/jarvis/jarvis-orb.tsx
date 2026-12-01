"use client";

import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { handPointer, handPointerLive } from "@/lib/client/hand-rotation";
import { HOLO_PITCH_MAX, holoControl } from "@/lib/client/holo-control";
import type { JarvisThemeId } from "@/hooks/jarvis/use-theme";

export interface DragState {
  touched: boolean;
  dragging: boolean;
  yaw: number;
  pitch: number;
  lastX: number;
  lastY: number;
}

const ROTATION_SMOOTHING = 6;
const MAX_PITCH = 0.6;

/* ------------------------------------------------------------------ palette */
/* Each interface theme gives the hologram its own character: not just a
   re-tint, but a different debris density, shape behavior, spin tempo and
   glitch signature — Classic is the disciplined cyan HUD, Workshop the
   chaotic molten debris planet, Tower a polished silver lattice, Ultron a
   jagged crimson machine-vision construct. */

export interface OrbStyle {
  /** Outer debris — dim fragments. */
  debrisDim: string[];
  /** Outer debris — bright fragments. */
  debrisBright: string[];
  /** Hot streak highlights (near-white on the hottest). */
  hot: string[];
  /** Inner sphere base tint (state color lerps on top). */
  core: string;
  /** Ambient dust particles. */
  dust: string;
  /** Halo backdrop gradient stops. */
  haloIn: string;
  haloMid: string;
  haloOut: string;
  /** Nucleus glow gradient stops. */
  glowInner: string;
  glowMid: string;
  glowOuter: string;
  /** Core glow / streak / ray sprite colors. */
  glowColor: string;
  streakColor: string;
  rayColor: string;
  /** Inner swirl + comet colors. */
  swirlColor: string;
  cometColor: string;
  orbitColors: [string, string, string, string];
  /** Debris counts (dim / bright / hot / streak / mid-band / tri / band). */
  debrisCount: [number, number, number, number, number, number, number];
  shellDustCount: number;
  ambientDustCount: number;
  /** Radial jitter of debris arcs (jagged vs orderly). */
  jitter: number;
  /** Debris shell tilt (radians, Z). */
  tilt: number;
  /** Rotation tempo multiplier. */
  spin: number;
  /** Hologram glitch flicker intensity (0 = steady). */
  glitch: number;
  /** Nucleus vortex arm count. */
  vortexArms: number;
}

const ORB_STYLES: Record<JarvisThemeId, OrbStyle> = {
  classic: {
    debrisDim: ["#0b3a4a", "#0e4a5e", "#12617a", "#0d5468"],
    debrisBright: ["#22d3ee", "#67e8f9"],
    hot: ["#a5f3fc", "#e0feff"],
    core: "#22d3ee",
    dust: "#3fd6e8",
    haloIn: "rgba(8, 26, 32, 0.42)",
    haloMid: "rgba(6, 20, 26, 0.3)",
    haloOut: "rgba(4, 10, 14, 0)",
    glowInner: "rgba(255,255,255,1)",
    glowMid: "rgba(140,235,255,0.55)",
    glowOuter: "rgba(30,170,210,0)",
    glowColor: "#bdf3ff",
    streakColor: "#8ee7ff",
    rayColor: "#5fd6f0",
    swirlColor: "#67e8f9",
    cometColor: "#cffafe",
    orbitColors: ["#12617a", "#0e4a5e", "#15708c", "#0d5468"],
    debrisCount: [90, 36, 14, 18, 22, 18, 3],
    shellDustCount: 4200,
    ambientDustCount: 480,
    jitter: 0.012,
    tilt: 0.26,
    spin: 1,
    glitch: 1,
    vortexArms: 5,
  },
  workshop: {
    debrisDim: ["#6b2a06", "#7a3a08", "#9a4a10", "#a63c08"],
    debrisBright: ["#ff6a00", "#ff9d33"],
    hot: ["#ffc266", "#ffe9a8"],
    core: "#ff6a00",
    dust: "#ff8a33",
    haloIn: "rgba(24, 17, 10, 0.42)",
    haloMid: "rgba(20, 14, 9, 0.3)",
    haloOut: "rgba(10, 7, 4, 0)",
    glowInner: "rgba(255,255,255,1)",
    glowMid: "rgba(255,200,120,0.55)",
    glowOuter: "rgba(255,110,20,0)",
    glowColor: "#ffd9a0",
    streakColor: "#ffc266",
    rayColor: "#ffb050",
    swirlColor: "#ff9d33",
    cometColor: "#ffc266",
    orbitColors: ["#9a4a10", "#7a3a08", "#a85218", "#8a4a10"],
    debrisCount: [160, 60, 20, 30, 36, 30, 3],
    shellDustCount: 6500,
    ambientDustCount: 600,
    jitter: 0.018,
    tilt: 0.26,
    spin: 1,
    glitch: 1,
    vortexArms: 5,
  },
  tower: {
    debrisDim: ["#2b3644", "#33414f", "#3e4e5f", "#47596b"],
    debrisBright: ["#a5c4e1", "#cbdff2"],
    hot: ["#e2e8f0", "#f8fafc"],
    core: "#a5c4e1",
    dust: "#b9d0e6",
    haloIn: "rgba(16, 24, 34, 0.4)",
    haloMid: "rgba(12, 19, 28, 0.28)",
    haloOut: "rgba(6, 10, 16, 0)",
    glowInner: "rgba(255,255,255,1)",
    glowMid: "rgba(205,226,246,0.5)",
    glowOuter: "rgba(140,170,200,0)",
    glowColor: "#eef4fb",
    streakColor: "#d7e5f4",
    rayColor: "#a9c6e2",
    swirlColor: "#cbdff2",
    cometColor: "#f1f7fd",
    orbitColors: ["#3e4e5f", "#33414f", "#47596b", "#2b3644"],
    debrisCount: [70, 28, 12, 14, 18, 14, 2],
    shellDustCount: 3000,
    ambientDustCount: 380,
    jitter: 0.006,
    tilt: 0.14,
    spin: 0.72,
    glitch: 0.45,
    vortexArms: 4,
  },
  ultron: {
    debrisDim: ["#4a0a14", "#5c0e1a", "#731220", "#5a101d"],
    debrisBright: ["#fb7185", "#f43f5e"],
    hot: ["#fda4af", "#ffe4e6"],
    core: "#fb7185",
    dust: "#f4527a",
    haloIn: "rgba(30, 6, 12, 0.46)",
    haloMid: "rgba(24, 5, 10, 0.32)",
    haloOut: "rgba(12, 3, 6, 0)",
    glowInner: "rgba(255,255,255,1)",
    glowMid: "rgba(255,160,175,0.6)",
    glowOuter: "rgba(230,40,80,0)",
    glowColor: "#ffd0d8",
    streakColor: "#fb8aa0",
    rayColor: "#f43f5e",
    swirlColor: "#fb7185",
    cometColor: "#ffe4e6",
    orbitColors: ["#731220", "#5c0e1a", "#8a1626", "#5a101d"],
    debrisCount: [130, 55, 24, 26, 30, 22, 4],
    shellDustCount: 5600,
    ambientDustCount: 540,
    jitter: 0.03,
    tilt: 0.4,
    spin: 1.35,
    glitch: 1.5,
    vortexArms: 7,
  },
};

/** Outer debris shell radius (fills ~85-90% of frame height). */
const R_OUTER = 1.15;
/** Inner wireframe sphere radius (~50% of outer diameter). */
const R_INNER = 0.55;

/* ------------------------------------------------------------------ types */

/** A debris fragment whose opacity glitches like a failing hologram. */
interface Fragment {
  mat: THREE.LineBasicMaterial;
  base: number;
  phase: number;
  speed: number;
}

interface OrbRefs {
  root: THREE.Group;
  body: THREE.Group;
  /** Chaotic outer shell of broken arc segments (tilted ~15° Z). */
  debris: THREE.Group;
  fragments: Fragment[];
  /** Dense tilted wireframe sphere (20° X, 30° Z) with spiral trails. */
  inner: THREE.Group;
  swirl: THREE.Group;
  /** White-hot nucleus with lens streak + rays. */
  core: THREE.Group;
  coreGlow: THREE.Sprite;
  streak: THREE.Sprite;
  /** Tight swirling filaments around the nucleus. */
  coreSwirl: THREE.Group;
  /** Edge-on elliptical orbits with traveling comets. */
  orbitA: THREE.Group;
  orbitB: THREE.Group;
  cometA: THREE.Group;
  cometB: THREE.Group;
  particles: THREE.Points;
  particleMat: THREE.ShaderMaterial;
  /** Dense surface chunk dust — the fat fiery clumps on the shell. */
  shellDust: THREE.Points;
  shellMat: THREE.ShaderMaterial;
  halo: THREE.Mesh;
  /** State-tinted materials (inner grid, swirl, comets, core glow). */
  tinted: (THREE.LineBasicMaterial | THREE.SpriteMaterial)[];
  colorHex: string;
  setColor(hex: string): void;
}

/* ------------------------------------------------------------------ helpers */

/** Deterministic-ish random helpers (visual chaos, not physics). */
const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

/** Canvas radial-gradient sprite texture (fake bloom without postprocessing). */
function glowTexture(inner: string, mid: string, outer: string): THREE.Texture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.35, mid);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Additive-blended sprite (glow blob / lens streak / ray). */
function addSprite(
  parent: THREE.Object3D,
  texture: THREE.Texture,
  color: string,
  opacity: number,
  scale: [number, number, number],
  rotation = 0
): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: texture,
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    rotation,
  });
  const s = new THREE.Sprite(mat);
  s.scale.set(scale[0], scale[1], scale[2]);
  parent.add(s);
  return s;
}

/** Random unit vector — orientation axis for debris arcs. */
function randomAxis(): THREE.Vector3 {
  const z = rand(-1, 1);
  const a = rand(0, Math.PI * 2);
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return new THREE.Vector3(r * Math.cos(a), r * Math.sin(a), z);
}

/** Orthonormal basis (u, v) ⊥ axis. */
function basisFrom(axis: THREE.Vector3): [THREE.Vector3, THREE.Vector3] {
  const helper = Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(axis, helper).normalize();
  const v = new THREE.Vector3().crossVectors(axis, u).normalize();
  return [u, v];
}

/**
 * One broken arc segment: a partial great-circle chord on a sphere of
 * radius R at a random orientation — the "hologram debris" look.
 */
function arcFragment(
  parent: THREE.Object3D,
  fragments: Fragment[],
  R: number,
  minSpan: number,
  maxSpan: number,
  color: string,
  opacity: number,
  style: OrbStyle
) {
  const span = rand(minSpan, maxSpan);
  const axis = randomAxis();
  const [u, v] = basisFrom(axis);
  const start = rand(0, Math.PI * 2);
  const N = Math.max(8, Math.round(span * 24));
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= N; i++) {
    const a = start + (i / N) * span;
    // Radial jitter — jagged themes (Ultron) shred the arcs, orderly ones
    // (Tower, Classic) keep near-perfect great circles.
    const r = R * (1 + (Math.random() - 0.5) * 2 * style.jitter * (i % 2 === 0 ? 1 : 0.4));
    pts.push(new THREE.Vector3().addScaledVector(u, Math.cos(a) * r).addScaledVector(v, Math.sin(a) * r));
  }
  const mat = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
  parent.add(line);
  fragments.push({ mat, base: opacity, phase: rand(0, Math.PI * 2), speed: rand(0.4, 2.4) });

  // Bright/hot fragments get chunky twin lines — thick "hot spot" clumps.
  if (opacity > 0.4 && Math.random() < 0.75) {
    for (const dir of [-1, 1]) {
      const twinMat = mat.clone();
      twinMat.color.set(pick(style.hot));
      twinMat.opacity = opacity * 0.6;
      const offset = new THREE.Vector3().addScaledVector(axis, 0.018 * dir);
      const pts2 = pts.map((p) => p.clone().add(offset));
      parent.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts2), twinMat));
      fragments.push({ mat: twinMat, base: twinMat.opacity, phase: rand(0, Math.PI * 2), speed: rand(0.4, 2.4) });
    }
  }
}

/** A small triangular mesh patch on the shell surface. */
function triPatch(parent: THREE.Object3D, fragments: Fragment[], R: number, style: OrbStyle) {
  const center = randomAxis().multiplyScalar(R);
  const tangent = randomAxis();
  const bitangent = new THREE.Vector3().crossVectors(center.clone().normalize(), tangent).normalize();
  const s = rand(0.05, 0.16);
  const pts = [
    center.clone().addScaledVector(tangent, rand(-s, s)).addScaledVector(bitangent, rand(-s, s)),
    center.clone().addScaledVector(tangent, rand(-s, s)).addScaledVector(bitangent, rand(-s, s)),
    center.clone().addScaledVector(tangent, rand(-s, s)).addScaledVector(bitangent, rand(-s, s)),
    // back to first point → closed triangle
  ];
  pts.push(pts[0].clone());
  const mat = new THREE.LineBasicMaterial({
    color: pick(style.debrisBright),
    transparent: true,
    opacity: rand(0.2, 0.4),
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  parent.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
  fragments.push({ mat, base: mat.opacity, phase: rand(0, Math.PI * 2), speed: rand(0.4, 2.4) });
}

/** Points along a circle of given radius/height in XZ (latitude ring). */
function latRing(R: number, phi: number, segments = 96): THREE.Vector3[] {
  const r = R * Math.sin(phi);
  const y = R * Math.cos(phi);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(r * Math.cos(t), y, r * Math.sin(t)));
  }
  return pts;
}

/** Points along a full meridian (pole to pole) at longitude theta. */
function meridian(R: number, theta: number, segments = 96): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const phi = (i / segments) * Math.PI;
    pts.push(
      new THREE.Vector3(
        R * Math.sin(phi) * Math.cos(theta),
        R * Math.cos(phi),
        R * Math.sin(phi) * Math.sin(theta)
      )
    );
  }
  return pts;
}

/** Spherical spiral: diagonal vortex trail wrapping the inner sphere. */
function spiral(R: number, theta0: number, turns: number, phiFrom = 0.15, phiTo = Math.PI - 0.15): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  const N = 140;
  for (let i = 0; i <= N; i++) {
    const phi = phiFrom + (i / N) * (phiTo - phiFrom);
    const theta = theta0 + turns * phi;
    pts.push(
      new THREE.Vector3(
        R * Math.sin(phi) * Math.cos(theta),
        R * Math.cos(phi),
        R * Math.sin(phi) * Math.sin(theta)
      )
    );
  }
  return pts;
}

/** Line loop helper — additive glowing line from points. */
function glowLine(parent: THREE.Object3D, pts: THREE.Vector3[], color: string, opacity: number): THREE.Line {
  const mat = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
  parent.add(line);
  return line;
}

/* ------------------------------------------------------------- scene build */

function buildOrb(stateColor: string, style: OrbStyle): OrbRefs {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const tinted: OrbRefs["tinted"] = [];
  const amber = new THREE.Color(style.core);
  // Subtle state tint — the base stays amber like the reference image.
  const stateTint = amber.clone().lerp(new THREE.Color(stateColor), 0.15);
  const tintHex = "#" + stateTint.getHexString();

  /* --- halo backdrop disc (dim, behind everything, barely visible) --- */
  const haloTex = glowTexture(style.haloIn, style.haloMid, style.haloOut);
  const haloMat = new THREE.MeshBasicMaterial({
    map: haloTex,
    transparent: true,
    depthWrite: false,
  });
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 2.7), haloMat);
  halo.position.z = -1.7;
  root.add(halo);

  /* --- outer chaotic debris shell (tilted ~15° Z) --- */
  const debris = new THREE.Group();
  debris.rotation.z = style.tilt;
  body.add(debris);
  const fragments: Fragment[] = [];

  // Broken arc segments — the chaotic shell. Counts, colors and jaggedness
  // all come from the active theme's orb style.
  const [dimN, brightN, hotN, streakN, midN, triN, bandN] = style.debrisCount;
  for (let i = 0; i < dimN; i++) {
    arcFragment(debris, fragments, R_OUTER, 0.2, 1.3, pick(style.debrisDim), rand(0.08, 0.26), style);
  }
  for (let i = 0; i < brightN; i++) {
    arcFragment(debris, fragments, R_OUTER, 0.15, 0.9, pick(style.debrisBright), rand(0.2, 0.4), style);
  }
  for (let i = 0; i < hotN; i++) {
    arcFragment(debris, fragments, R_OUTER, 0.1, 0.5, pick(style.hot), rand(0.4, 0.75), style);
  }
  // Long bright streak arcs sweeping around the shell.
  for (let i = 0; i < streakN; i++) {
    arcFragment(debris, fragments, R_OUTER * rand(0.97, 1.02), 1.5, 2.8, pick(style.debrisBright.concat(style.hot)), rand(0.18, 0.4), style);
  }
  // Mid-shell debris bands at smaller radii.
  for (let i = 0; i < midN; i++) {
    arcFragment(debris, fragments, R_OUTER * rand(0.8, 0.94), 0.15, 0.9, pick(style.debrisDim), rand(0.08, 0.22), style);
  }
  // Triangular mesh patches.
  for (let i = 0; i < triN; i++) {
    triPatch(debris, fragments, R_OUTER * rand(0.94, 1.0), style);
  }
  // Dominant diagonal spiral bands sweeping across the whole orb.
  for (let i = 0; i < bandN; i++) {
    const band = glowLine(debris, spiral(R_OUTER * rand(0.98, 1.01), rand(0, Math.PI * 2), rand(0.7, 1.1), 0.1, Math.PI - 0.1), pick(style.debrisBright.concat(style.hot)), rand(0.45, 0.7));
    band.rotation.x = rand(-0.6, 0.6);
  }

  /* --- inner tilted wireframe sphere (20° X, 30° Z) --- */
  const inner = new THREE.Group();
  inner.rotation.x = 0.35; // ~20°
  inner.rotation.z = 0.52; // ~30°
  body.add(inner);

  // Latitude rings every 15° — faint grid.
  for (let deg = 15; deg < 180; deg += 15) {
    const line = glowLine(inner, latRing(R_INNER, (deg * Math.PI) / 180), tintHex, deg % 45 === 0 ? 0.22 : 0.12);
    tinted.push(line.material as THREE.LineBasicMaterial);
  }
  // Meridians every 30°.
  for (let deg = 0; deg < 360; deg += 30) {
    const line = glowLine(inner, meridian(R_INNER, (deg * Math.PI) / 180), tintHex, 0.13);
    tinted.push(line.material as THREE.LineBasicMaterial);
  }

  /* --- spiral vortex trails wrapping the inner sphere --- */
  const swirl = new THREE.Group();
  inner.add(swirl);
  for (let i = 0; i < 3; i++) {
    const line = glowLine(swirl, spiral(R_INNER * 1.04, rand(0, Math.PI * 2), rand(1.8, 2.6)), style.swirlColor, rand(0.32, 0.55));
    tinted.push(line.material as THREE.LineBasicMaterial);
  }

  /* --- white-hot nucleus with lens streak + rays --- */
  const core = new THREE.Group();
  core.position.x = 0.07; // hot spot sits off-center like the reference
  body.add(core);

  const glowTex = glowTexture(style.glowInner, style.glowMid, style.glowOuter);
  const coreGlow = addSprite(core, glowTex, style.glowColor, 0.75, [0.55, 0.55, 1]);
  tinted.push(coreGlow.material as THREE.SpriteMaterial);

  // Horizontal lens-flare streak through the nucleus.
  const streakTex = glowTexture("rgba(255,255,255,0.9)", style.glowMid, style.glowOuter);
  const streak = addSprite(core, streakTex, style.streakColor, 0.45, [1.3, 0.04, 1]);
  // Diagonal rays at varied angles.
  const rayAngles = [0.26, -0.52, 1.31, -1.05, 0.79, -0.35];
  for (const a of rayAngles) {
    addSprite(core, streakTex, style.rayColor, 0.16, [rand(0.4, 0.7), 0.018, 1], a);
  }

  // Turbulent swirling vortex filaments — the dominant core structure.
  const coreSwirl = new THREE.Group();
  coreSwirl.position.x = 0.02; // asymmetric, not a perfect radial glow
  core.add(coreSwirl);
  const vortexArm = (a0: number, scale: number): THREE.Vector3[] => {
    const pts: THREE.Vector3[] = [];
    const N = 80;
    for (let i = 0; i <= N; i++) {
      const t = 0.08 + (i / N) * 0.92; // normalized radius
      const ang = a0 + t * (6.5 + scale * 3); // turns tighten inward
      const r = t * 0.3 * scale;
      pts.push(new THREE.Vector3(r * Math.cos(ang), r * Math.sin(ang), rand(-0.03, 0.03) * scale));
    }
    return pts;
  };
  for (let i = 0; i < style.vortexArms; i++) {
    const line = glowLine(coreSwirl, vortexArm((i * Math.PI * 2) / style.vortexArms + rand(-0.4, 0.4), rand(0.75, 1.25)), pick(style.hot), rand(0.6, 0.95));
    tinted.push(line.material as THREE.LineBasicMaterial);
  }

  /* --- edge-on elliptical orbits — broken sketchy arcs + comets --- */
  const ellipse = (Rx: number, Ry: number, from = 0, to = Math.PI * 2): THREE.Vector3[] => {
    const curve = new THREE.EllipseCurve(0, 0, Rx, Ry, from, to, false, 0);
    return curve.getPoints(120).map((p) => new THREE.Vector3(p.x, p.y, 0));
  };

  /** One orbit as several faint broken arc segments (sketchy, not clean). */
  const brokenOrbit = (parent: THREE.Group, Rx: number, Ry: number, color: string) => {
    for (let s = 0; s < 5; s++) {
      const from = rand(0, Math.PI * 2);
      glowLine(parent, ellipse(Rx, Ry, from, from + rand(0.5, 1.6)), color, rand(0.12, 0.24));
    }
  };

  const orbitA = new THREE.Group();
  orbitA.rotation.set(0.35, 0.3, 0.55); // upper-left sweep
  body.add(orbitA);
  brokenOrbit(orbitA, 1.62, 0.42, style.orbitColors[0]);
  const cometA = new THREE.Group();
  orbitA.add(cometA);
  const cometALine = glowLine(cometA, ellipse(1.62, 0.42, 0, 0.35), style.cometColor, 0.85);
  tinted.push(cometALine.material as THREE.LineBasicMaterial);

  const orbitB = new THREE.Group();
  orbitB.rotation.set(-0.3, -0.5, -0.4); // lower-right sweep
  body.add(orbitB);
  brokenOrbit(orbitB, 1.45, 0.38, style.orbitColors[1]);
  const cometB = new THREE.Group();
  orbitB.add(cometB);
  const cometBLine = glowLine(cometB, ellipse(1.45, 0.38, 0, 0.3), style.cometColor, 0.7);
  tinted.push(cometBLine.material as THREE.LineBasicMaterial);

  // Two extra faint receding orbits at varied angles.
  const orbitC = new THREE.Group();
  orbitC.rotation.set(0.15, -0.9, 0.2);
  body.add(orbitC);
  brokenOrbit(orbitC, 1.3, 0.34, style.orbitColors[2]);
  const orbitD = new THREE.Group();
  orbitD.rotation.set(-0.5, 0.8, -0.15);
  body.add(orbitD);
  brokenOrbit(orbitD, 1.72, 0.46, style.orbitColors[3]);

  /* --- flickering particles (custom shader, per-point color) --- */
  // Ambient dust in the shell volume + dense "chunky" surface dust that
  // gives the shell its fat, fiery clumps (thin 1px arcs alone read sparse).
  const makeParticles = (
    count: number,
    position: () => THREE.Vector3,
    color: () => THREE.Color,
    sizeRange: [number, number],
    alphaBase: number,
    alphaVar: number
  ): { points: THREE.Points; mat: THREE.ShaderMaterial } => {
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const speeds = new Float32Array(count);
    const sizes = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const p = position();
      positions[i * 3] = p.x;
      positions[i * 3 + 1] = p.y;
      positions[i * 3 + 2] = p.z;
      const c = color();
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
      phases[i] = rand(0, Math.PI * 2);
      speeds[i] = rand(0.5, 2.2);
      sizes[i] = rand(sizeRange[0], sizeRange[1]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
    geo.setAttribute("phase", new THREE.BufferAttribute(phases, 1));
    geo.setAttribute("speed", new THREE.BufferAttribute(speeds, 1));
    geo.setAttribute("psize", new THREE.BufferAttribute(sizes, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `
        attribute vec3 aColor;
        attribute float phase;
        attribute float speed;
        attribute float psize;
        uniform float uTime;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vAlpha = ${alphaBase.toFixed(2)} + ${alphaVar.toFixed(2)} * abs(sin(uTime * speed + phase));
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          // psize is in pixels at the orb's nominal depth (~3.4 units).
          gl_PointSize = psize * (3.4 / -mv.z);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          float a = smoothstep(0.5, 0.0, d) * vAlpha;
          gl_FragColor = vec4(vColor, a);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const points = new THREE.Points(geo, mat);
    return { points, mat };
  };

  // Palette-weighted shell chunk color: mostly dim, some bright, rare hot.
  const chunkColor = () => {
    const roll = Math.random();
    const hex = roll < 0.55 ? pick(style.debrisDim) : roll < 0.88 ? pick(style.debrisBright) : pick(style.hot);
    return new THREE.Color(hex);
  };

  // Dense surface dust — tiny gritty embers clumped into lumpy organic
  // patches on the shell (the reference's dominant texture).
  const clusters = Array.from({ length: 30 }, () => randomAxis());
  const clumpyShellPos = () => {
    const dir =
      Math.random() < 0.65
        ? pick(clusters).clone().add(randomAxis().multiplyScalar(0.4)).normalize()
        : randomAxis();
    return dir.multiplyScalar(R_OUTER * rand(0.96, 1.03));
  };
  const shellDust = makeParticles(style.shellDustCount, clumpyShellPos, chunkColor, [1.5, 5.5], 0.28, 0.45);
  body.add(shellDust.points);

  // Ambient dust scattered through the shell volume.
  const dustColor = new THREE.Color(style.dust);
  const ambient = makeParticles(style.ambientDustCount, () => randomAxis().multiplyScalar(R_OUTER * rand(0.75, 1.28)), () => dustColor, [2, 4.5], 0.16, 0.34);
  const particles = ambient.points;
  const particleMat = ambient.mat;
  body.add(particles);

  // Set state color with only a subtle blend so the base look stays amber.
  const setColor = (hex: string) => {
    const mixed = amber.clone().lerp(new THREE.Color(hex), 0.15);
    for (const m of tinted) {
      m.color.copy(mixed);
    }
  };

  return {
    root,
    body,
    debris,
    fragments,
    inner,
    swirl,
    core,
    coreGlow,
    streak,
    coreSwirl,
    orbitA,
    orbitB,
    cometA,
    cometB,
    particles,
    particleMat,
    shellDust: shellDust.points,
    shellMat: shellDust.mat,
    halo,
    tinted,
    colorHex: stateColor,
    setColor,
  };
}

/* ------------------------------------------------------------------ component */

/**
 * The JARVIS hologram orb — its character is bound to the interface theme:
 * switching theme swaps the palette, debris density, jaggedness, spin tempo
 * and glitch signature, and the scene graph rebuilds in place.
 *
 * Rotation is driven four ways, in priority:
 *   1. point-to-rotate gesture (deltas streamed by hands-control),
 *   2. hand tracking (MediaPipe palm position via hands-control),
 *   3. pointer drag on the panel,
 *   4. a slow idle showcase spin (toggleable).
 */
export function JarvisOrb({
  color,
  theme,
  dragRef,
  pulsing,
}: {
  color: string;
  theme: JarvisThemeId;
  dragRef: { current: DragState };
  pulsing: boolean;
}) {
  /** Mount target for the imperatively-built scene graph. */
  const host = useRef<THREE.Group>(null);
  /** Scene handles — created inside the frame loop (no hook provenance). */
  const scene = useRef<(OrbRefs & { theme: JarvisThemeId }) | null>(null);
  /** Render-side smoothed pose (rotation is lerped, never snapped). */
  const rot = useRef({ yaw: 0, pitch: 0, zoom: 1, revision: 0 });
  /** Latest prop values, synced via effects (read in the frame loop). */
  const colorRef = useRef(color);
  const pulsingRef = useRef(pulsing);
  const themeRef = useRef(theme);

  useEffect(() => {
    colorRef.current = color;
  }, [color]);
  useEffect(() => {
    pulsingRef.current = pulsing;
  }, [pulsing]);
  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  // Dispose the imperative scene graph on unmount or theme change (via the
  // host group). Theme swaps rebuild the whole orb in its new character.
  useEffect(() => {
    return () => {
      const target = host.current;
      if (!target) return;
      target.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
          obj.geometry.dispose();
          const mat = (obj as THREE.Mesh).material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else if (mat instanceof THREE.Material) mat.dispose();
        }
      });
      target.clear();
    };
  }, [theme]);

  useFrame((state, delta) => {
    // Build the orb on the first frame, or rebuild it when the theme's
    // character changes (dispose old graph, new style next frame).
    if (!scene.current && host.current) {
      const orb = buildOrb(colorRef.current, ORB_STYLES[themeRef.current]);
      host.current.add(orb.root);
      scene.current = { ...orb, theme: themeRef.current };
    } else if (scene.current && scene.current.theme !== themeRef.current) {
      const target = host.current;
      if (target) {
        target.traverse((obj) => {
          if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
            obj.geometry.dispose();
            const mat = (obj as THREE.Mesh).material;
            if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
            else if (mat instanceof THREE.Material) mat.dispose();
          }
        });
        target.clear();
      }
      scene.current = null;
      return;
    }
    const orb = scene.current;
    if (!orb) return;
    const g = orb.body;
    const s = ORB_STYLES[themeRef.current];
    const now = state.clock.elapsedTime;
    const pulsing = pulsingRef.current;

    // Apply state color changes (idle → listening → speaking …).
    if (orb.colorHex !== colorRef.current) {
      orb.setColor(colorRef.current);
      orb.colorHex = colorRef.current;
    }

    // --- gesture controls: consume rotation deltas + reset snap ---
    if (holoControl.revision !== rot.current.revision) {
      rot.current = { yaw: 0, pitch: 0, zoom: 1, revision: holoControl.revision };
      g.rotation.set(0, 0, 0);
    }
    rot.current.yaw += holoControl.yawDelta;
    rot.current.pitch = THREE.MathUtils.clamp(
      rot.current.pitch + holoControl.pitchDelta,
      -HOLO_PITCH_MAX,
      HOLO_PITCH_MAX
    );
    holoControl.yawDelta = 0;
    holoControl.pitchDelta = 0;

    // --- rotation control (point-steer > hand > drag > idle showcase) ---
    let targetYaw: number;
    let targetPitch: number;
    if (holoControl.pointing) {
      targetYaw = rot.current.yaw;
      targetPitch = rot.current.pitch;
    } else if (handPointerLive()) {
      const screenX = 1 - handPointer.x;
      const screenY = handPointer.y;
      targetYaw = (screenX - 0.5) * Math.PI * 1.6;
      targetPitch = THREE.MathUtils.clamp((screenY - 0.5) * 1.1, -MAX_PITCH, MAX_PITCH);
    } else if (dragRef.current.touched) {
      targetYaw = dragRef.current.yaw;
      targetPitch = THREE.MathUtils.clamp(dragRef.current.pitch, -MAX_PITCH, MAX_PITCH);
    } else {
      if (holoControl.spin) rot.current.yaw += 0.3 * holoControl.spinSpeed * delta * s.spin;
      targetYaw = rot.current.yaw;
      targetPitch = Math.sin(now * 0.4) * 0.06;
    }
    const k = 1 - Math.exp(-ROTATION_SMOOTHING * delta);
    rot.current.yaw += (targetYaw - rot.current.yaw) * k;
    rot.current.pitch += (targetPitch - rot.current.pitch) * k;
    g.rotation.y = rot.current.yaw;
    g.rotation.x = rot.current.pitch;

    // --- gesture zoom (three = in, rock = out), smoothed ---
    rot.current.zoom += (holoControl.zoom - rot.current.zoom) * k;
    g.scale.setScalar(rot.current.zoom);

    // Idle float around frame center.
    g.position.y = Math.sin(now * 0.8) * 0.03;

    // Outer debris shell churns slowly; inner sphere counter-rotates.
    // Tempo scales with the theme's character (Tower glides, Ultron rages).
    orb.debris.rotation.y += delta * 0.11 * s.spin;
    orb.inner.rotation.y -= delta * 0.22 * s.spin;
    // Spiral vortex trails sweep around the inner sphere.
    orb.swirl.rotation.y += delta * 0.55 * s.spin;

    // Comets travel along their edge-on ellipses.
    orb.cometA.rotation.z += delta * 0.8 * s.spin;
    orb.cometB.rotation.z -= delta * 0.55 * s.spin;

    // Dust drift + shader time for per-point flicker.
    orb.particles.rotation.y += delta * 0.07 * s.spin;
    orb.particleMat.uniforms.uTime.value = now;
    orb.particles.position.y = Math.sin(now * 0.5) * 0.04;
    // Shell chunk dust churns with the debris shell, wobbling its axis.
    orb.shellDust.rotation.y += delta * 0.11 * s.spin;
    orb.shellDust.rotation.x = Math.sin(now * 0.13) * 0.15;
    orb.shellMat.uniforms.uTime.value = now;

    // Nucleus pulses — fast when active, breathing when idle.
    const corePulse = pulsing ? 1 + Math.sin(now * 6) * 0.22 : 1 + Math.sin(now * 1.8) * 0.08;
    orb.coreGlow.scale.set(0.55 * corePulse, 0.55 * corePulse, 1);
    orb.streak.scale.set(1.3 * corePulse, 0.04, 1);
    // Vortex filaments swirl fast around the nucleus.
    orb.coreSwirl.rotation.z += delta * 1.6 * s.spin;

    // Hologram glitch flicker across every debris fragment — intensity and
    // signature are the theme's character (Tower: calm scan, Ultron: spasms).
    const t = now * s.glitch;
    for (const f of orb.fragments) {
      const glitch =
        0.72 +
        0.2 * Math.sin(t * f.speed + f.phase) +
        0.13 * Math.sin(t * f.speed * 3.1 + f.phase * 2.7);
      f.mat.opacity = f.base * Math.max(0.25, glitch);
    }
  });

  return <group ref={host} />;
}
