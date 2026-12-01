"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * JARVIS interface themes.
 *
 * A theme is a CSS-variable palette declared in globals.css under
 * `html[data-jarvis-theme="<id>"]`. Switching themes only flips that
 * data attribute (plus a localStorage key) — every component re-skins
 * instantly with zero re-render cost beyond this hook's subscribers.
 */

export type JarvisThemeId = "classic" | "workshop" | "tower" | "ultron";

export interface JarvisThemeDef {
  id: JarvisThemeId;
  label: string;
  tagline: string;
  /** Three swatch colors for the settings preview cards. */
  dots: [string, string, string];
}

export const THEMES: JarvisThemeDef[] = [
  {
    id: "classic",
    label: "Classic HUD",
    tagline: "Mark-I arc-reactor cyan — the original JARVIS holographic interface.",
    dots: ["#22d3ee", "#0ea5e9", "#0b1220"],
  },
  {
    id: "workshop",
    label: "Stark Workshop",
    tagline: "Tony's Malibu garage — hot-rod gold, welder orange, warm blackout.",
    dots: ["#fbbf24", "#f97316", "#14100a"],
  },
  {
    id: "tower",
    label: "Avengers Tower",
    tagline: "Polished steel and silver-blue glass, 90 floors above Manhattan.",
    dots: ["#a5c4e1", "#e2e8f0", "#0a0f16"],
  },
  {
    id: "ultron",
    label: "Ultron Protocol",
    tagline: "Crimson machine-vision palette. Peace in our time — probably.",
    dots: ["#fb7185", "#f43f5e", "#140609"],
  },
];

const STORAGE_KEY = "jarvis-theme";
const IDS = THEMES.map((t) => t.id) as JarvisThemeId[];

function isThemeId(value: unknown): value is JarvisThemeId {
  return typeof value === "string" && (IDS as string[]).includes(value);
}

// ---------- tiny external store (cross-component sync, no re-render storms) ----------

let currentTheme: JarvisThemeId = "classic";
const listeners = new Set<() => void>();

if (typeof window !== "undefined") {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isThemeId(stored)) {
      currentTheme = stored;
      document.documentElement.dataset.jarvisTheme = currentTheme;
    }
  } catch {
    // private mode / blocked storage — classic stays
  }
}

function emit() {
  for (const listener of listeners) listener();
}

export function setJarvisTheme(id: JarvisThemeId): void {
  if (id === currentTheme) return;
  currentTheme = id;
  if (typeof window !== "undefined") {
    document.documentElement.dataset.jarvisTheme = id;
    try {
      window.localStorage.setItem(STORAGE_KEY, id);
    } catch {
      // ignore — theme still applies for this session
    }
  }
  emit();
}

export function cycleJarvisTheme(): void {
  const index = IDS.indexOf(currentTheme);
  setJarvisTheme(IDS[(index + 1) % IDS.length]);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): JarvisThemeId {
  return currentTheme;
}

function getServerSnapshot(): JarvisThemeId {
  return "classic";
}

/** Reactive read of the active JARVIS theme. */
export function useJarvisTheme(): JarvisThemeId {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** Convenience for switcher UIs: current theme + setters memoized. */
export function useJarvisThemeControls() {
  const theme = useJarvisTheme();
  const setTheme = useCallback((id: JarvisThemeId) => setJarvisTheme(id), []);
  const cycle = useCallback(() => cycleJarvisTheme(), []);
  return { theme, setTheme, cycle };
}
