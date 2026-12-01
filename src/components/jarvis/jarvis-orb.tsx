"use client";

import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { handPointer, handPointerLive } from "@/lib/client/hand-rotation";
import { HOLO_PITCH_MAX, holoControl } from "@/lib/client/holo-control";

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
/* Recreated from the reference screenshot: an amber/orange hologram orb. */

/** Outer debris — dim fragments (deep red-orange/burnt embers). */
const DEBRIS_DIM = ["#6b2a06", "#7a3a08", "#9a4a10", "#a63c08"];
/** Outer debris — bright fragments (deep orange). */
const DEBRIS_BRIGHT = ["#ff6a00", "#ff9d33"];
/** Hot streak highlights (near-white only on the hottest). */
const HOT = ["#ffc266", "#ffe9a8"];
/** Inner sphere grid / swirl / comets — state tinted. */
const AMBER_CORE = "#ff6a00";
/** Ambient dust particles. */
const DUST = "#ff8a33";
/** Halo backdrop — dim, barely visible against black. */
const HALO_IN = "rgba(24, 17, 10, 0.42)";
const HALO_OUT = "rgba(10, 7, 4, 0)";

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
  opacity: number
) {
  const span = rand(minSpan, maxSpan);
  const axis = randomAxis();
  const [u, v] = basisFrom(axis);
  const start = rand(0, Math.PI * 2);
  const N = Math.max(8, Math.round(span * 24));
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= N; i++) {
    const a = start + (i / N) * span;
    pts.push(new THREE.Vector3().addScaledVector(u, Math.cos(a) * R).addScaledVector(v, Math.sin(a) * R));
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
      twinMat.color.set(pick(HOT));
      twinMat.opacity = opacity * 0.6;
      const offset = new THREE.Vector3().addScaledVector(axis, 0.018 * dir);
      const pts2 = pts.map((p) => p.clone().add(offset));
      parent.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts2), twinMat));
      fragments.push({ mat: twinMat, base: twinMat.opacity, phase: rand(0, Math.PI * 2), speed: rand(0.4, 2.4) });
    }
  }
}

/** A small triangular mesh patch on the shell surface. */
function triPatch(parent: THREE.Object3D, fragments: Fragment[], R: number) {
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
    color: pick(DEBRIS_BRIGHT),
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

function buildOrb(stateColor: string): OrbRefs {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const tinted: OrbRefs["tinted"] = [];
  const amber = new THREE.Color(AMBER_CORE);
  // Subtle state tint — the base stays amber like the reference image.
  const stateTint = amber.clone().lerp(new THREE.Color(stateColor), 0.15);
  const tintHex = "#" + stateTint.getHexString();

  /* --- halo backdrop disc (dim, behind everything, barely visible) --- */
  const haloTex = glowTexture(HALO_IN, "rgba(20, 14, 9, 0.3)", HALO_OUT);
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
  debris.rotation.z = 0.26; // ~15°
  body.add(debris);
  const fragments: Fragment[] = [];

  // ~275 broken arc segments — the chaotic shell, faint ember arcs mostly
  // buried in the particle noise with scattered bright streaks.
  for (let i = 0; i < 160; i++) {
    arcFragment(debris, fragments, R_OUTER, 0.2, 1.3, pick(DEBRIS_DIM), rand(0.08, 0.26));
  }
  for (let i = 0; i < 60; i++) {
    arcFragment(debris, fragments, R_OUTER, 0.15, 0.9, pick(DEBRIS_BRIGHT), rand(0.2, 0.4));
  }
  for (let i = 0; i < 20; i++) {
    arcFragment(debris, fragments, R_OUTER, 0.1, 0.5, pick(HOT), rand(0.4, 0.75));
  }
  // Long bright streak arcs sweeping around the shell.
  for (let i = 0; i < 30; i++) {
    arcFragment(debris, fragments, R_OUTER * rand(0.97, 1.02), 1.5, 2.8, pick(DEBRIS_BRIGHT.concat(HOT)), rand(0.18, 0.4));
  }
  // Mid-shell debris bands at smaller radii.
  for (let i = 0; i < 36; i++) {
    arcFragment(debris, fragments, R_OUTER * rand(0.8, 0.94), 0.15, 0.9, pick(DEBRIS_DIM), rand(0.08, 0.22));
  }
  // Triangular mesh patches.
  for (let i = 0; i < 30; i++) {
    triPatch(debris, fragments, R_OUTER * rand(0.94, 1.0));
  }
  // Dominant diagonal spiral bands sweeping across the whole orb —
  // the reference's brightest filament structure.
  for (let i = 0; i < 3; i++) {
    const band = glowLine(debris, spiral(R_OUTER * rand(0.98, 1.01), rand(0, Math.PI * 2), rand(0.7, 1.1), 0.1, Math.PI - 0.1), pick(DEBRIS_BRIGHT.concat(HOT)), rand(0.45, 0.7));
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
    const line = glowLine(swirl, spiral(R_INNER * 1.04, rand(0, Math.PI * 2), rand(1.8, 2.6)), "#ff9d33", rand(0.32, 0.55));
    tinted.push(line.material as THREE.LineBasicMaterial);
  }

  /* --- white-hot nucleus with lens streak + rays --- */
  const core = new THREE.Group();
  core.position.x = 0.07; // hot spot sits off-center like the reference
  body.add(core);

  const glowTex = glowTexture("rgba(255,255,255,1)", "rgba(255,200,120,0.55)", "rgba(255,110,20,0)");
  const coreGlow = addSprite(core, glowTex, "#ffd9a0", 0.75, [0.55, 0.55, 1]);
  tinted.push(coreGlow.material as THREE.SpriteMaterial);

  // Horizontal lens-flare streak through the nucleus.
  const streakTex = glowTexture("rgba(255,244,220,0.9)", "rgba(255,170,80,0.45)", "rgba(255,120,30,0)");
  const streak = addSprite(core, streakTex, "#ffc266", 0.45, [1.3, 0.04, 1]);
  // Diagonal rays at varied angles.
  const rayAngles = [0.26, -0.52, 1.31, -1.05, 0.79, -0.35];
  for (const a of rayAngles) {
    addSprite(core, streakTex, "#ffb050", 0.16, [rand(0.4, 0.7), 0.018, 1], a);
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
  for (let i = 0; i < 5; i++) {
    const line = glowLine(coreSwirl, vortexArm((i * Math.PI * 2) / 5 + rand(-0.4, 0.4), rand(0.75, 1.25)), pick(HOT), rand(0.6, 0.95));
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
  brokenOrbit(orbitA, 1.62, 0.42, "#9a4a10");
  const cometA = new THREE.Group();
  orbitA.add(cometA);
  const cometALine = glowLine(cometA, ellipse(1.62, 0.42, 0, 0.35), "#ffc266", 0.85);
  tinted.push(cometALine.material as THREE.LineBasicMaterial);

  const orbitB = new THREE.Group();
  orbitB.rotation.set(-0.3, -0.5, -0.4); // lower-right sweep
  body.add(orbitB);
  brokenOrbit(orbitB, 1.45, 0.38, "#7a3a08");
  const cometB = new THREE.Group();
  orbitB.add(cometB);
  const cometBLine = glowLine(cometB, ellipse(1.45, 0.38, 0, 0.3), "#ffc266", 0.7);
  tinted.push(cometBLine.material as THREE.LineBasicMaterial);

  // Two extra faint receding orbits at varied angles.
  const orbitC = new THREE.Group();
  orbitC.rotation.set(0.15, -0.9, 0.2);
  body.add(orbitC);
  brokenOrbit(orbitC, 1.3, 0.34, "#a85218");
  const orbitD = new THREE.Group();
  orbitD.rotation.set(-0.5, 0.8, -0.15);
  body.add(orbitD);
  brokenOrbit(orbitD, 1.72, 0.46, "#8a4a10");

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
    const hex = roll < 0.55 ? pick(DEBRIS_DIM) : roll < 0.88 ? pick(DEBRIS_BRIGHT) : pick(HOT);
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
  const shellDust = makeParticles(6500, clumpyShellPos, chunkColor, [1.5, 5.5], 0.28, 0.45);
  body.add(shellDust.points);

  // Ambient dust scattered through the shell volume.
  const dustColor = new THREE.Color(DUST);
  const ambient = makeParticles(600, () => randomAxis().multiplyScalar(R_OUTER * rand(0.75, 1.28)), () => dustColor, [2, 4.5], 0.16, 0.34);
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
 * The JARVIS hologram orb — recreated from the uploaded reference image:
 * a chaotic amber hologram "planet" with a fragmented debris shell, a
 * tilted inner wireframe sphere wrapped in spiral vortex trails, a
 * white-hot nucleus with lens-flare streaks, edge-on elliptical orbits
 * with traveling comets, a dim halo backdrop and flickering dust.
 *
 * Rotation is driven four ways, in priority:
 *   1. point-to-rotate gesture (deltas streamed by hands-control),
 *   2. hand tracking (MediaPipe palm position via hands-control),
 *   3. pointer drag on the panel,
 *   4. a slow idle showcase spin (toggleable).
 */
export function JarvisOrb({
  color,
  dragRef,
  pulsing,
}: {
  color: string;
  dragRef: { current: DragState };
  pulsing: boolean;
}) {
  /** Mount target for the imperatively-built scene graph. */
  const host = useRef<THREE.Group>(null);
  /** Scene handles — created inside the frame loop (no hook provenance). */
  const scene = useRef<OrbRefs | null>(null);
  /** Render-side smoothed pose (rotation is lerped, never snapped). */
  const rot = useRef({ yaw: 0, pitch: 0, zoom: 1, revision: 0 });
  /** Latest prop values, synced via effects (read in the frame loop). */
  const colorRef = useRef(color);
  const pulsingRef = useRef(pulsing);

  useEffect(() => {
    colorRef.current = color;
  }, [color]);
  useEffect(() => {
    pulsingRef.current = pulsing;
  }, [pulsing]);

  // Dispose the imperative scene graph on unmount (via the host group).
  useEffect(() => {
    return () => {
      const target = host.current;
      if (!target) return;
      target.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
          obj.geometry.dispose();
        }
      });
      target.clear();
    };
  }, []);

  useFrame((state, delta) => {
    // Build the orb on the first frame (after the host group exists).
    if (!scene.current && host.current) {
      const orb = buildOrb(colorRef.current);
      host.current.add(orb.root);
      scene.current = orb;
    }
    const orb = scene.current;
    if (!orb) return;
    const g = orb.body;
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
      if (holoControl.spin) rot.current.yaw += 0.3 * holoControl.spinSpeed * delta;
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
    orb.debris.rotation.y += delta * 0.11;
    orb.inner.rotation.y -= delta * 0.22;
    // Spiral vortex trails sweep around the inner sphere.
    orb.swirl.rotation.y += delta * 0.55;

    // Comets travel along their edge-on ellipses.
    orb.cometA.rotation.z += delta * 0.8;
    orb.cometB.rotation.z -= delta * 0.55;

    // Dust drift + shader time for per-point flicker.
    orb.particles.rotation.y += delta * 0.07;
    orb.particleMat.uniforms.uTime.value = now;
    orb.particles.position.y = Math.sin(now * 0.5) * 0.04;
    // Shell chunk dust churns with the debris shell, wobbling its axis.
    orb.shellDust.rotation.y += delta * 0.11;
    orb.shellDust.rotation.x = Math.sin(now * 0.13) * 0.15;
    orb.shellMat.uniforms.uTime.value = now;

    // Nucleus pulses — fast when active, breathing when idle.
    const corePulse = pulsing ? 1 + Math.sin(now * 6) * 0.22 : 1 + Math.sin(now * 1.8) * 0.08;
    orb.coreGlow.scale.set(0.55 * corePulse, 0.55 * corePulse, 1);
    orb.streak.scale.set(1.3 * corePulse, 0.04, 1);
    // Vortex filaments swirl fast around the nucleus.
    orb.coreSwirl.rotation.z += delta * 1.6;

    // Hologram glitch flicker across every debris fragment.
    for (const f of orb.fragments) {
      const glitch =
        0.72 +
        0.2 * Math.sin(now * f.speed + f.phase) +
        0.13 * Math.sin(now * f.speed * 3.1 + f.phase * 2.7);
      f.mat.opacity = f.base * Math.max(0.25, glitch);
    }
  });

  return <group ref={host} />;
}
