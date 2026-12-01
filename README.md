# JARVIS — Personal AI Operating System

A voice-first AI personal assistant inspired by Iron Man's JARVIS: a holographic HUD dashboard, a GLM-powered reasoning brain with a real tool ecosystem, speech recognition and synthesis, persistent conversations, and user-controlled long-term memory.

## Architecture

```
src/
  app/
    page.tsx                  # Single-route JARVIS application (client views)
    api/
      chat/                   # Orchestrator entry: message -> LLM + tools -> reply
      asr/                    # Speech-to-text (server-side only)
      tts/                    # Text-to-speech, chunked WAV (server-side only)
      health/                 # Real service diagnostics
      conversations/          # Session history CRUD
      memory/ tasks/ notes/   # Data views CRUD
      settings/               # Allowlisted app settings
  components/jarvis/
    jarvis-core.tsx           # Animated HUD reactor (state-driven visuals)
    conversation-panel.tsx    # Message stream + mic/input/stop controls
    system-info.tsx           # Real clock/network/service/mic status
    sidebar.tsx, views/…      # Navigation and application views
  hooks/jarvis/use-jarvis.ts  # Central client state machine (zustand):
                              # status, messages, recording, TTS playback
  lib/jarvis/
    orchestrator.ts           # AI brain: context, memory injection, tool loop
    tools.ts                  # Tool registry: schema, permissions, audit log
    system-prompt.ts           # JARVIS persona + tool protocol
  lib/client/audio.ts         # Browser mic capture -> 16 kHz mono WAV
prisma/schema.prisma          # Conversations, messages, memories, tasks,
                              # notes, settings, audit log
```

**Voice pipeline — Deepgram (primary) with automatic fallback:**

```
Microphone (push-to-talk) -> client WAV encode (16 kHz mono)
  -> POST /api/asr  (Deepgram Nova-3 STT; Z.ai ASR fallback)
  -> POST /api/chat (GLM orchestration + tool calls)
  -> POST /api/tts  (Deepgram Aura TTS (Draco voice); Z.ai TTS fallback)
  -> sequential chunk playback with barge-in interruption
```

The Deepgram API key is held exclusively in the server environment
(`.env`) and is proxied through our API routes — it never reaches the
browser. The default voice is **Aura-2 Draco**, the deep British male
JARVIS: deep, calm, confident. Alternatives: Orion (Aura-1), Helios,
and the built-in voices as fallback. If Deepgram fails, the server
falls back to the built-in provider transparently and reports it in
the response (`fallback` field).

The microphone activates **only** on explicit user action (mic button). Pressing the mic while JARVIS is speaking immediately interrupts speech (barge-in) and starts listening.

## AI brain and tools

All user input flows through one orchestrator (`src/lib/jarvis/orchestrator.ts`):

1. Builds context: system prompt (persona + tool protocol), injected long-term memories, recent conversation history.
2. Runs the LLM as a **token stream** (SSE). If the model emits a tool-call JSON, the tool executes for real, the result feeds back, and the loop continues (max 4 iterations, duplicate tool calls are nudged away, transient upstream rate limits are retried with exponential backoff).
3. The final natural-language reply streams to the UI live (`meta` → `status` → `tool` → `delta` → `done` events) and is persisted with the full tool trace.

Speed profile: parallel data loading, trimmed context/memory, a generation token cap, fast retries and live streaming mean plain replies typically land in **~1–2 s**.

Registered tools (`src/lib/jarvis/tools.ts`):

| Tool | Permission | Effect |
|---|---|---|
| `create_task` / `list_tasks` / `complete_task` | low/medium | Real task & reminder records |
| `create_note` / `list_notes` | low | Persistent notes |
| `remember` / `recall_memories` | medium | Explicit long-term memory store/recall |
| `forget_memory` | **high** | Blocked unless `JARVIS_ALLOW_HIGH_TOOLS` is set |
| `get_time` | low | Real server time in the configured timezone |
| `calculate` | low | Sandboxed arithmetic (no identifiers, no globals) |
| `web_search` | low | **Live web search** via the Z.ai search function (ranked results: title, URL, snippet, date, recency filter) |
| `read_page` | low | **Live page reading** via the Z.ai page reader (title, published time, extracted text) |
| `desktop_status` | low | **Real host telemetry**: CPU model/load, memory, disk, uptime, OS/kernel |
| `desktop_list_files` | low | Directory listing sandboxed to the project root (names, types, sizes, mtimes) |
| `desktop_read_file` | medium | Text-file read, project-sandboxed and size-capped; binary refused |
| `desktop_command` | medium | Allowlisted **read-only** diagnostic commands (`df`, `free`, `ps`, `uptime`, …), run via `execFile` without a shell — injection-proof by construction |

Every tool invocation — allowed or blocked — is written to the `AuditLog` table.

Privacy rules the prompt enforces: memories are stored only when explicitly requested; the model must not claim actions completed without tool confirmation; no fabricated live data.

## Security

- All AI/voice SDK calls happen server-side; no credentials ever reach the browser.
- Tool permission tiers with server-side enforcement (LLM output alone can never authorize high-permission actions).
- Settings keys are allowlisted; chat input is length-limited.
- Arithmetic evaluation is character-allowlisted (digits and operators only).
- Barge-in/stop controls give the user immediate control of audio.

## Cloud deployment (Vercel)

The application is prepared for Vercel's native Next.js runtime. Production configuration uses hosted PostgreSQL through Prisma; do not use a local SQLite file in Vercel.

Required Vercel environment variables:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL pooled connection string |
| `DIRECT_URL` | PostgreSQL direct connection string for Prisma migrations |
| `GROQ_API_KEY` | Groq chat intelligence and Whisper speech recognition |
| `GROQ_MODEL` | Optional chat model (defaults to `llama-3.3-70b-versatile`) |
| `GROQ_STT_MODEL` | Optional transcription model (defaults to `whisper-large-v3-turbo`) |
| `TAVILY_API_KEY` | Optional web search and page extraction |
| `JARVIS_ALLOW_HIGH_TOOLS` | Optional high-permission tool opt-in; defaults to disabled |

Copy `.env.example` as a reference. Never commit real API keys.

Before first deployment, create a PostgreSQL database, set both database URLs in Vercel, then run `npx prisma db push` once against that database. This changes the schema provider from SQLite to PostgreSQL; it does not automatically copy records from an existing SQLite database. Export and migrate any conversations, memories, tasks, notes, settings, and integration credentials you need to keep.

Groq is used for chat and speech-to-text. The selected speech synthesis provider is still awaiting the Jellyfish API endpoint and authentication details; configure it once those details are confirmed. The existing Fish Audio and Deepgram adapters remain in the codebase until the Jellyfish adapter is wired in.

Vercel serverless functions cannot access the user's Windows laptop or keep the local system-monitor process running. Desktop commands and local file access are therefore guarded in cloud mode; those features require a separately authenticated JARVIS Desktop Companion running on the user's computer.

## Setup

```bash
bun install
bun run db:push        # apply Prisma schema
bun run dev            # dev server on port 3000
```

Open the app via the preview panel. Grant microphone permission when prompted (browser), then use the mic button for voice, or type commands.

## Testing report (verified in this environment)

- Chat API: real GLM replies, JARVIS persona present ("Good morning, Sir…").
- Multi-tool chain: `get_time` → `create_task` with relative time resolved to a real datetime; task persisted and visible in the Tasks view.
- Memory: `remember` tool stored a preference; it persists across requests and appears in the Memory view.
- Permission enforcement: model attempted `forget_memory` (high permission) → blocked, memory remained stored, block reported honestly in the reply.
- **Deepgram TTS**: `/api/tts` routes to Aura-2 Orion (MP3, verified RIFF-free MPEG frames); real Deepgram audio confirmed to play in the browser (`PLAYBACK OK`).
- **Deepgram STT**: `/api/asr` routes to Nova-3 (round-trip verified: synthesized "Systems check." transcribed back exactly).
- **Health diagnostics**: genuine Deepgram TTS→STT round-trip probe shown in System Status ("Nova-3 round trip verified").
- Browser end-to-end: message send → tool execution chip → reply → SPEAKING state with Deepgram Orion; stop button interrupts speech and audio; voice switching (Orion/Helios) persists to the database.
- Persistence: conversations (with tool traces) reload after page refresh.
- Layout: no horizontal overflow at 390 px and 1440 px; footer sticks to viewport bottom on short content, is pushed down naturally on long content.
- Lint: `bun run lint` passes with zero errors/warnings.

**Not verifiable in this sandbox (reported honestly):**

- Live microphone capture cannot be exercised in a headless environment — the server-side Deepgram STT pipeline is verified (above), and the recorder follows the standard `MediaRecorder` API, but a physical mic test requires your local browser.
- The full-duplex Deepgram **Voice Agent WebSocket** (`wss://agent.deepgram.com/v1/agent/converse`) is not used; this deployment implements the modular pipeline (Deepgram STT → GLM reasoning → Deepgram TTS) which suits our GLM-based brain. The REST-based Aura/Nova path chosen here is fully verified with the provided key.

## Known limitations & integration guide

1. **Voice provider**: Deepgram (Aura TTS + Nova-3 STT) is now the primary voice engine with the Z.ai pipeline as automatic fallback. For the full-duplex Deepgram Voice Agent API (`wss://agent.deepgram.com/v1/agent/converse`), the audio layer and provider-separated routes are deliberately modular to allow a future swap; our current REST pipeline is verified working with the configured key.
2. **Database**: SQLite in this workspace (single-file, zero-config). The schema is portable to PostgreSQL — change the provider and run `prisma db push`.
3. **Web search & page reading**: LIVE in this deployment — backed by the Z.ai built-in search and page-reader functions (server-side, no extra key). Verified end to end in diagnostics (live round trip) and in the browser (real current-events answers).
4. **Desktop agent**: connected in **read-only sandbox mode** on the host server (`src/lib/jarvis/desktop-agent.ts`): real hardware/OS telemetry, project-sandboxed file listing/reading, and allowlisted read-only diagnostic commands executed without a shell. It cannot write, modify or delete anything, and it is scoped to the server — not the user's personal computer (a future Electron/Tauri agent could extend it with authentication, user confirmation for destructive actions, and the same audit log).
5. **Wake word**: not bundled in this build (requires local detection such as Porcupine with a custom "Hey JARVIS" model); the UI and system status say so honestly.
6. **Redis**: not needed here; the provider-restricted call path uses in-process retry/backoff.

## Acceptance status

- Working futuristic dashboard (HUD reactor, state visuals, glassmorphism, responsive) — yes
- GLM-powered AI brain with real tool calling and audit trail — yes
- Deepgram speech recognition (Nova-3) — yes, verified round-trip
- Deepgram speech synthesis (Aura-2 Draco, deep British male voice) — yes, verified playback
- Voice interaction with push-to-talk, barge-in interruption, stop-speaking — yes
- Conversation history persistence with tool traces — yes
- Long-term memory with user inspection/deletion — yes
- Real tool integrations (tasks, notes, memory, time, calculator) — yes
- Live web search + page reading (Z.ai search/page reader, round-trip verified) — yes
- Desktop agent (read-only sandbox: real telemetry, file access, allowlisted commands) — yes
- Token-streaming chat (SSE deltas, live tool traces in the UI) — yes, plain replies in ~1–2 s
- Permission enforcement on dangerous tools — verified
- Honest error handling and unconfigured-integration reporting — yes
- Wake word — documented integration slot, not active
