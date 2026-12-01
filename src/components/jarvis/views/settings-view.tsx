"use client";

import { useEffect, useState } from "react";
import { Settings2, Volume2, Gauge, Mic2, Sparkles, Clock, Hand, Palette, Check } from "lucide-react";
import { useJarvis } from "@/hooks/jarvis/use-jarvis";
import { AVAILABLE_VOICES } from "@/lib/jarvis/types";
import { THEMES, useJarvisThemeControls, type JarvisThemeId } from "@/hooks/jarvis/use-theme";

interface VoiceOption {
  id: string;
  label: string;
  provider: "deepgram" | "zai";
}

function Section({ title, icon: Icon, children }: { title: string; icon: typeof Volume2; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-white/8 bg-white/[0.03] p-4">
      <h3 className="hud-text mb-3 flex items-center gap-2 text-[11px] uppercase tracking-[0.2em] text-cyan-100/70">
        <Icon className="h-4 w-4 text-cyan-300" /> {title}
      </h3>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="min-w-0">
        <div className="text-sm text-slate-200">{label}</div>
        {hint && <div className="text-xs text-slate-500">{hint}</div>}
      </div>
      {children && <div className="shrink-0 sm:pl-2">{children}</div>}
    </div>
  );
}

const inputClass =
  "h-9 rounded-lg border border-cyan-300/20 bg-black/40 px-2.5 text-sm text-cyan-50 focus:border-cyan-300/50 focus:outline-none";

export function SettingsView() {
  const settings = useJarvis((s) => s.settings);
  const saveSettings = useJarvis((s) => s.saveSettings);
  const loadSettings = useJarvis((s) => s.loadSettings);
  const [voices, setVoices] = useState<VoiceOption[]>(AVAILABLE_VOICES.map((v) => ({ ...v, provider: "zai" as const })));

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  // Voice options come from the server: Deepgram Aura voices are listed
  // only when the key is configured there (never shipped to the client).
  useEffect(() => {
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.voices) setVoices(d.voices);
      })
      .catch(() => undefined);
  }, []);

  const speechOn = settings.speechEnabled === "true";
  const speed = Number(settings.speed) || 0.95;
  const handsOn = settings.handsControlEnabled === "true";
  const { theme, setTheme } = useJarvisThemeControls();

  return (
    <div className="glass-panel jarvis-scroll m-2 min-h-0 flex-1 overflow-y-auto rounded-xl p-4 md:m-3 md:p-6">
      <h2 className="hud-text mb-4 flex items-center gap-2 text-sm uppercase tracking-[0.2em] text-cyan-100">
        <Settings2 className="h-4 w-4 text-cyan-300" /> Settings
      </h2>

      <div className="grid gap-3 lg:grid-cols-2">
        <Section title="Appearance" icon={Palette}>
          <div className="grid grid-cols-2 gap-2">
            {THEMES.map((t) => {
              const selected = theme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTheme(t.id as JarvisThemeId)}
                  aria-pressed={selected}
                  aria-label={`Theme: ${t.label}`}
                  className={`flex min-h-[44px] flex-col items-start gap-1.5 rounded-lg border p-2.5 text-left transition-colors ${
                    selected
                      ? "border-cyan-300/50 bg-cyan-300/10 shadow-[inset_0_0_12px_var(--hud-glow-faint)]"
                      : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"
                  }`}
                >
                  <span className="flex w-full items-center justify-between gap-1">
                    <span className="text-xs font-medium text-slate-200">{t.label}</span>
                    {selected && <Check className="h-3.5 w-3.5 shrink-0 text-cyan-300" aria-hidden="true" />}
                  </span>
                  <span className="flex gap-1" aria-hidden="true">
                    {t.dots.map((c) => (
                      <span key={c} className="h-3 w-3 rounded-full border border-white/20" style={{ background: c }} />
                    ))}
                  </span>
                  <span className="text-[10px] leading-snug text-slate-500">{t.tagline}</span>
                </button>
              );
            })}
          </div>
          <p className="text-xs text-slate-500">
            Applies instantly and persists on this device. You can also cycle themes with the palette button in the top bar.
          </p>
        </Section>

        <Section title="Voice" icon={Volume2}>
          <Row label="Voice" hint="JARVIS (Fish Audio) is the cloned reference voice — it performs the expressive markers JARVIS speaks with ([directions], whispers, pronunciation hints). DRACO/JAM are fallbacks — 0.9–0.95× speed for the film cadence">
            <select
              value={settings.voice}
              onChange={(e) => void saveSettings({ voice: e.target.value })}
              aria-label="Voice selection"
              className={`${inputClass} w-64 max-w-[55vw]`}
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.provider === "fish" ? "◆ " : v.provider === "deepgram" ? "◇ " : "○ "}
                  {v.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Speaking speed" hint={`${speed.toFixed(1)}× — 0.9–0.95× gives the measured Vision/JARVIS cadence`}>
            <input
              type="range"
              min={0.5}
              max={2}
              step={0.05}
              value={speed}
              onChange={(e) => void saveSettings({ speed: e.target.value })}
              aria-label="Speaking speed"
              className="w-32 accent-cyan-400"
            />
          </Row>
          <Row label="Expressive delivery" hint="JARVIS speaks with Fish Audio acting markers: bracketed stage directions, whispered emphasis and phoneme hints — rendered into the performance automatically">
            <span className="hud-text rounded-full border border-emerald-300/30 bg-emerald-300/10 px-3 py-1 text-xs text-emerald-200/80">FISH AUDIO</span>
          </Row>
          <Row label="Voice responses" hint="Speak answers aloud automatically">
            <button
              type="button"
              onClick={() => void saveSettings({ speechEnabled: speechOn ? "false" : "true" })}
              role="switch"
              aria-checked={speechOn}
              className={`hud-text rounded-full border px-3 py-1 text-xs ${speechOn ? "border-emerald-300/40 bg-emerald-300/15 text-emerald-200" : "border-white/15 bg-white/5 text-slate-400"}`}
            >
              {speechOn ? "ON" : "OFF"}
            </button>
          </Row>
        </Section>

        <Section title="Hands-free control" icon={Hand}>
          <Row
            label="Gesture control"
            hint="Control JARVIS with hand gestures via the webcam — all detection runs locally, nothing is uploaded"
          >
            <button
              type="button"
              onClick={() => void saveSettings({ handsControlEnabled: handsOn ? "false" : "true" })}
              role="switch"
              aria-checked={handsOn}
              className={`hud-text rounded-full border px-3 py-1 text-xs ${handsOn ? "border-emerald-300/40 bg-emerald-300/15 text-emerald-200" : "border-white/15 bg-white/5 text-slate-400"}`}
            >
              {handsOn ? "ON" : "OFF"}
            </button>
          </Row>
          <p className="text-xs leading-relaxed text-slate-400">
            When enabled, a control panel appears on the dashboard. Hologram gestures act on the 3D model directly — no prompt is sent to JARVIS. Hold a gesture for about half a second to fire:
            <span className="block pt-1 text-[11px] text-cyan-200/60">
              Open palm — start listening · Fist — silence · Thumbs up — new session · Thumbs down — reset hologram · Point — point to rotate (live) · Two fingers — toggle system view · Pinch — mute/unmute voice · Three fingers — zoom in · Rock — zoom out · Shaka — auto-spin on/off
            </span>
          </p>
        </Section>

        <Section title="AI" icon={Sparkles}>
          <Row label="Address user as" hint="How JARVIS addresses you">
            <input
              value={settings.addressAs}
              onChange={(e) => void saveSettings({ addressAs: e.target.value })}
              aria-label="How JARVIS addresses you"
              className={`${inputClass} w-32`}
            />
          </Row>
          <div>
            <div className="mb-1 text-sm text-slate-200">Additional operator instructions</div>
            <div className="mb-1.5 text-xs text-slate-500">Appended to the JARVIS system prompt — configure behavior without touching code.</div>
            <textarea
              value={settings.systemPromptExtra}
              onChange={(e) => void saveSettings({ systemPromptExtra: e.target.value })}
              aria-label="Additional system prompt"
              rows={4}
              placeholder="e.g. Always respond in bullet points."
              className="jarvis-scroll w-full rounded-lg border border-cyan-300/20 bg-black/40 px-3 py-2 text-sm text-cyan-50 placeholder:text-cyan-100/30 focus:border-cyan-300/50 focus:outline-none"
            />
          </div>
        </Section>

        <Section title="Locale" icon={Clock}>
          <Row label="Timezone" hint="Used for time reasoning and the dashboard clock">
            <input
              value={settings.timezone}
              onChange={(e) => void saveSettings({ timezone: e.target.value })}
              aria-label="Timezone"
              className={`${inputClass} w-40`}
            />
          </Row>
        </Section>

        <Section title="Privacy & wake word" icon={Mic2}>
          <Row
            label="Wake word"
            hint="Local wake-word detection is not bundled in this build; listed as unconfigured in system status. Nothing is uploaded while idle — the microphone only activates when you press it."
          >
            <span className="hud-text rounded-full border border-amber-300/30 bg-amber-300/10 px-3 py-1 text-xs text-amber-200/80">NOT AVAILABLE</span>
          </Row>
          <Row label="Memory control" hint="Inspect and delete stored memories in the Memory view">
            <span className="hud-text text-xs text-slate-400">SEE MEMORY VIEW</span>
          </Row>
        </Section>

        <Section title="Connected integrations" icon={Gauge}>
          <p className="text-xs leading-relaxed text-slate-400">
            Fish Audio voice engine: <span className="text-emerald-300/80">configured — S2.1 Pro TTS with the cloned JARVIS reference voice (expressive markers performed), key held server-side only</span>.
            Deepgram fallback: <span className="text-emerald-300/80">Aura TTS (Draco) and Nova-3 STT active, keys held server-side only</span>.
            Web search: <span className="text-emerald-300/80">live</span> — Z.ai search + page reader, verified end to end in diagnostics.
            Desktop agent: <span className="text-emerald-300/80">connected, read-only sandbox</span> — real system telemetry, sandboxed file access and allowlisted diagnostic commands; it cannot write, modify or delete anything.
            Database, AI core and speech services are live — see System Status.
          </p>
        </Section>
      </div>
    </div>
  );
}
