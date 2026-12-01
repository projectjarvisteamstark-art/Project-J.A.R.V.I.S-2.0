# J.A.R.V.I.S — Project J.A.R.V.I.S 2.0

> **J.A.R.V.I.S** — Just A Rather Very Intelligent System. A Stark-inspired AI assistant web app with a holographic chat interface, voice (ASR + TTS), gesture control, WhatsApp Cloud API integration, system monitoring, and a full suite of Jarvis tools (memory, tasks, notes, conversations, integrations).

Built with **Next.js 16 (App Router) + TypeScript + Tailwind CSS 4 + shadcn/ui + Prisma (SQLite)**, powered by the **z-ai-web-dev-sdk** (LLM, VLM, image generation, web search, TTS, ASR).

## Features

- **Holographic chat interface** — 3D Jarvis orb, hologram visuals, hand-gesture control (MediaPipe), and clean message panels (no raw tool-call noise).
- **Voice** — speech-to-text (ASR) and text-to-speech (TTS) endpoints, Deepgram + Fish Audio integrations, plus client-side Web Speech fallback.
- **Tool orchestration** — Jarvis orchestrator with tools for web search, health signals, monitoring, memory, tasks, notes.
- **WhatsApp Cloud API integration** — connect a Meta WhatsApp Business number from the Integrations view and send messages through the chat.
- **System monitor** — realtime system metrics via a dedicated `system-monitor` mini-service (Bun + WebSocket through the Caddy gateway).
- **Dashboard views** — Conversations, Dashboard, Tasks, Notes, Memory, Integrations, System, Settings.
- **Database** — Prisma ORM with SQLite (`prisma/schema.prisma`, db file in `db/`).

## Project structure

```
src/
  app/                  # Next.js App Router pages + API routes
    api/                # chat, asr, tts, conversations, memory, tasks,
                        # notes, integrations, settings, monitor, health
  components/
    jarvis/             # Jarvis UI (orb, hologram, panels, views)
    ui/                 # shadcn/ui component library
  hooks/                # React hooks (jarvis state, theme, mobile)
  lib/
    jarvis/             # orchestrator, tools, prompts, integrations,
                        # monitor bridge, Deepgram / Fish Audio, web search
    client/             # audio, gestures, holo-control, speech markers
    db.ts               # Prisma client
mini-services/
  system-monitor/       # Bun mini-service for system metrics (WebSocket)
prisma/schema.prisma    # Database schema
tests/                  # Runtime/build smoke-test scripts
public/                 # Static assets (logo, MediaPipe wasm/models)
```

## Getting started

```bash
bun install
bun run db:push     # create the SQLite database from the Prisma schema
bun run dev         # start Next.js on port 3000
bun run dev         # (in mini-services/system-monitor) start the monitor service
```

> Note: `bun.lock` and binary assets (MediaPipe `.wasm` / `.task` model files) are not committed to keep the repo lean; they are installed/downloaded automatically via `bun install` and the MediaPipe package.

## Configuration

Secrets live in `.env` (not committed):
- `ZAI_*` — z-ai-web-dev-sdk credentials (used by all AI endpoints)
- WhatsApp Cloud API credentials are configured at runtime from the Integrations view (access token + phone number ID), stored in the settings table.

## Tech stack

| Layer      | Tech |
|------------|------|
| Framework  | Next.js 16, React 19, TypeScript 5 |
| Styling    | Tailwind CSS 4, shadcn/ui, Framer Motion |
| 3D / Vision| Three.js, React Three Fiber, MediaPipe Tasks Vision |
| Data       | Prisma ORM + SQLite, TanStack Query, Zustand |
| AI         | z-ai-web-dev-sdk (LLM / VLM / TTS / ASR / image / web search) |
| Realtime   | socket.io via Caddy gateway (`XTransformPort`) |
| Runtime    | Bun |

---

*Excelsior.*
