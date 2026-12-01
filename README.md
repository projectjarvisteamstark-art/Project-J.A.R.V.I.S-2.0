# J.A.R.V.I.S 2.0 — Just A Rather Very Intelligent System

> A voice-first personal AI operating system in the spirit of Tony Stark's JARVIS: a holographic HUD, a reasoning brain with a real, audited tool ecosystem, expressive speech I/O, gesture control, continuous host monitoring — and a switchable Stark-industrial interface.

**Stack:** Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · shadcn/ui · Prisma (SQLite) · Zustand · Three.js / React Three Fiber · MediaPipe Hands · Z.ai GLM

---

## Features

- **Holographic HUD dashboard** — an interactive 3D hologram orb (chaotic debris shell, wireframe core, elliptical orbits, bloom) rendered with React Three Fiber, with an animated 2D reactor fallback and live state-driven visuals.
- **AI brain with real tools** — streaming GLM orchestration (SSE) with a full tool ecosystem: tasks, notes, memory, live web search + page reading, host telemetry, sandboxed desktop agent, calculator, and more. Every invocation is permission-checked and written to an audit log.
- **Expressive voice I/O** — push-to-talk / hands-free speech recognition (browser Web Speech with a Deepgram Nova-3 / Z.ai ASR fallback) and speech synthesis (Fish Audio S2.1 Pro with the cloned JARVIS reference voice, Deepgram Aura fallback, browser speechSynthesis last resort), streamed sentence-by-sentence with barge-in interruption and Fish Audio acting markers (`[stage directions]`, whispers, phoneme hints).
- **Hands-free gesture control** — MediaPipe hand tracking entirely in-browser: static poses (hold to fire), trajectory motion gestures (swipes, pushes, traced circles) and two-hand gestures (pinch-and-spread zoom, palms-to-capture). Gestures drive the app (views, voice, sessions) and the hologram directly (rotate, zoom, spin) — no frames ever leave the browser.
- **Persistent data layer** — conversations with full tool traces, user-controlled long-term memory, tasks & reminders, notes, and app settings via Prisma/SQLite.
- **Continuous system monitoring** — a Bun mini-service samples the host every 10 s (CPU, memory, disk, load, processes) with a 6-hour history, anomaly detection, persisted alerts and a "missed items" digest JARVIS can brief you on.
- **Service integrations** — WhatsApp (Cloud API), Gmail, Google Drive, Google Calendar, GitHub, ChatGPT, Gemini, MS Word (.docx generation) and VS Code deep links. Credentials live server-side only; connecting runs a live verification.
- **4 switchable Stark themes** — Classic HUD, Stark Workshop, Avengers Tower and Ultron Protocol (see below).
- **Fully responsive** — mobile-first layout: compact icon navigation on phones, safe-area aware footer, touch-friendly controls, reduced animation load on small screens.

## Themes

The interface is a CSS-variable HUD system. Switching themes flips `html[data-jarvis-theme]` — every component re-skins instantly.

| Theme | Look |
|---|---|
| **Classic HUD** | Arc-reactor cyan — the original JARVIS holographic interface |
| **Stark Workshop** | Tony's Malibu garage — hot-rod gold, welder orange, warm blackout |
| **Avengers Tower** | Polished steel and silver-blue glass, 90 floors above Manhattan |
| **Ultron Protocol** | Crimson machine-vision palette |

Cycle themes from the palette button in the top bar or pick one in Settings → Appearance. The choice persists on the device and is applied before first paint (no flash).

## Architecture

```
src/
  app/
    page.tsx                  # Single-route JARVIS application (client views)
    api/
      chat/                   # Orchestrator entry: message -> LLM + tools -> reply (SSE)
      asr/  tts/              # Speech I/O, provider-fallback chains (server-side only)
      health/                 # Real service diagnostics (passive signals + cached probes)
      conversations/ memory/ tasks/ notes/ settings/ integrations/ monitor/
  components/jarvis/
    jarvis-orb.tsx            # The 3D hologram planet (imperative Three.js scene)
    jarvis-hologram.tsx       # Canvas, bloom, HUD bars, drag/pointer control
    hands-control.tsx         # MediaPipe gesture loop + camera HUD
    conversation-panel.tsx    # Message stream + mic/input controls
    sidebar.tsx, views/       # Navigation and application views
  hooks/jarvis/
    use-jarvis.ts             # Central client state machine (zustand)
    use-theme.ts              # Theme store (data-attribute + localStorage)
  lib/jarvis/
    orchestrator.ts           # AI brain: context, memory injection, streaming tool loop
    tools.ts                  # Tool registry: schemas, permission tiers, audit log
    system-prompt.ts          # JARVIS persona + tool protocol
    integrations.ts           # WhatsApp / Google / GitHub / OpenAI / Gemini / Word / VS Code
    monitor.ts, desktop-agent.ts, deepgram.ts, fish-audio.ts, web-search.ts
mini-services/system-monitor  # Bun telemetry service (port 3010)
prisma/schema.prisma          # Conversations, messages, memories, tasks, notes, settings, audit log, integrations, system alerts
```

## Setup

```bash
bun install
bun run db:push        # apply the Prisma schema
bun run dev            # dev server on port 3000
```

Optional environment variables:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | SQLite file URL |
| `JARVIS_ALLOW_HIGH_TOOLS` | Opt-in flag enabling high-permission tools |
| `DEEPGRAM_API_KEY` | Aura TTS / Nova-3 STT (server-side only) |
| `FISH_AUDIO_API_KEY` | Fish Audio S2.1 Pro TTS (server-side only) |

Note: large binary assets (`public/mediapipe/wasm/*`, `public/models/hand_landmarker.task`) are vendored locally in the deployment and are not included in this repository — install `@mediapipe/tasks-vision` and copy the vision WASM fileset and `hand_landmarker.task` model into `public/` to enable gesture control.

## Security

- All AI/voice/SDK calls happen server-side; no credentials ever reach the browser.
- Tool permission tiers with server-side enforcement; LLM output alone can never authorize high-permission actions.
- The desktop agent is sandboxed to the project root (path-resolved, symlink-safe), runs commands via `execFile` with no shell, and blocks shell operators by construction.
- Settings keys are allowlisted; chat input is length-limited; arithmetic evaluation is character-allowlisted.
- Memory is stored only when the user explicitly asks; the user can inspect and delete everything.
