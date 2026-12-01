"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Link2,
  Unlink,
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  XCircle,
  MessageCircle,
  Mail,
  HardDrive,
  CalendarDays,
  Github,
  Bot,
  Sparkles,
  FileText,
  Code2,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

interface FieldSpec {
  key: string;
  label: string;
  placeholder?: string;
  hint?: string;
  secret: boolean;
}

interface ServiceStatus {
  service: string;
  name: string;
  tagline: string;
  docsUrl: string;
  connected: boolean;
  label: string | null;
  tools: string[];
}

interface ServiceFull extends ServiceStatus {
  fields: FieldSpec[];
}

const ICONS: Record<string, typeof MessageCircle> = {
  whatsapp: MessageCircle,
  gmail: Mail,
  gdrive: HardDrive,
  gcalendar: CalendarDays,
  github: Github,
  chatgpt: Bot,
  gemini: Sparkles,
  word: FileText,
  vscode: Code2,
};

const FIELD_SPECS: Record<string, FieldSpec[]> = {
  whatsapp: [
    { key: "accessToken", label: "Permanent Access Token", placeholder: "EAAG…", secret: true, hint: "Meta App Dashboard → WhatsApp → API Setup" },
    { key: "phoneNumberId", label: "Phone Number ID", placeholder: "1234567890", secret: false, hint: "Same API Setup page" },
  ],
  gmail: [{ key: "accessToken", label: "OAuth 2.0 Access Token", placeholder: "ya29…", secret: true, hint: "Scope: gmail.send + gmail.readonly" }],
  gdrive: [{ key: "accessToken", label: "OAuth 2.0 Access Token", placeholder: "ya29…", secret: true, hint: "Scope: drive.readonly" }],
  gcalendar: [{ key: "accessToken", label: "OAuth 2.0 Access Token", placeholder: "ya29…", secret: true, hint: "Scope: calendar" }],
  github: [{ key: "token", label: "Personal Access Token", placeholder: "ghp_… / github_pat_…", secret: true, hint: "github.com/settings/tokens" }],
  chatgpt: [{ key: "apiKey", label: "OpenAI API Key", placeholder: "sk-…", secret: true, hint: "platform.openai.com/api-keys" }],
  gemini: [{ key: "apiKey", label: "Google AI API Key", placeholder: "AIza…", secret: true, hint: "aistudio.google.com/apikey" }],
  word: [],
  vscode: [],
};

export function IntegrationsView() {
  const { toast } = useToast();
  const [services, setServices] = useState<ServiceFull[]>([]);
  const [loading, setLoading] = useState(true);
  const [linking, setLinking] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/integrations");
      const data = await res.json();
      if (res.ok && Array.isArray(data.services)) {
        setServices(
          (data.services as ServiceStatus[]).map((s) => ({
            ...s,
            fields: FIELD_SPECS[s.service] ?? [],
          }))
        );
      }
    } catch {
      // empty state will show
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const connect = async (service: string) => {
    const spec = services.find((s) => s.service === service);
    if (!spec) return;
    setBusy(service);
    try {
      const credentials: Record<string, string> = {};
      for (const f of spec.fields) {
        const v = values[`${service}:${f.key}`]?.trim();
        if (v) credentials[f.key] = v;
      }
      const res = await fetch("/api/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ service, credentials }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Connect failed");
      setLinking(null);
      setValues((prev) => {
        const next = { ...prev };
        for (const f of spec.fields) delete next[`${service}:${f.key}`];
        return next;
      });
      await load();
      if (data.verification?.ok) {
        toast({ title: `${spec.name} linked`, description: data.verification.detail });
      } else {
        toast({
          title: `${spec.name} saved`,
          description: data.verification?.detail ?? "Live verification failed — check the credential.",
          variant: "destructive",
        });
      }
    } catch (error) {
      toast({
        title: `Could not link ${spec.name}`,
        description: error instanceof Error ? error.message : "Connect failed",
        variant: "destructive",
      });
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async (service: string) => {
    const spec = services.find((s) => s.service === service);
    setBusy(service);
    try {
      const res = await fetch(`/api/integrations?service=${encodeURIComponent(service)}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Disconnect failed");
      await load();
      toast({ title: `${spec?.name ?? service} unlinked` });
    } catch {
      toast({ title: `Could not unlink ${spec?.name ?? service}`, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const verify = async (service: string) => {
    const spec = services.find((s) => s.service === service);
    setBusy(service);
    try {
      const res = await fetch("/api/integrations", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ service }),
      });
      const data = await res.json();
      toast({
        title: data.ok ? `${spec?.name} verified` : `${spec?.name} check failed`,
        description: data.detail,
        variant: data.ok ? "default" : "destructive",
      });
    } catch {
      toast({ title: "Verification request failed", variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const linkedCount = services.filter((s) => s.connected).length;

  return (
    <div className="glass-panel m-2 flex min-h-0 flex-1 flex-col rounded-xl p-4 md:m-3 md:p-6">
      <h2 className="hud-text mb-1 flex items-center gap-2 text-sm uppercase tracking-[0.2em] text-cyan-100">
        <Link2 className="h-4 w-4 text-cyan-300" /> Integrations
      </h2>
      <p className="hud-text mb-4 text-[10px] tracking-[0.15em] text-cyan-100/40">
        LINK JARVIS TO YOUR SERVICES · CREDENTIALS STAY SERVER-SIDE · {linkedCount}/{services.length} LINKED
      </p>

      <div className="jarvis-scroll max-h-96 flex-1 space-y-2 overflow-y-auto pr-1">
        {loading && <p className="hud-text text-xs text-cyan-100/40">SCANNING SERVICE LINKS…</p>}

        {!loading && services.length === 0 && (
          <p className="hud-text text-xs text-cyan-100/40">NO INTEGRATION DATA. RELOAD THE PAGE.</p>
        )}

        {services.map((s) => {
          const Icon = ICONS[s.service] ?? Link2;
          const expanded = linking === s.service;
          return (
            <div
              key={s.service}
              className={cn(
                "rounded-lg border p-4 transition-colors",
                s.connected
                  ? "border-emerald-300/25 bg-emerald-300/5"
                  : "border-cyan-300/15 bg-black/30"
              )}
            >
              <div className="flex flex-wrap items-center gap-3">
                <div
                  className={cn(
                    "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border",
                    s.connected ? "border-emerald-300/40 bg-emerald-300/10 text-emerald-300" : "border-cyan-300/25 bg-cyan-300/8 text-cyan-300"
                  )}
                >
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="hud-text text-sm font-semibold tracking-wide text-cyan-50">{s.name}</span>
                    {s.connected ? (
                      <span className="hud-text inline-flex items-center gap-1 rounded-full border border-emerald-300/30 bg-emerald-300/10 px-2 py-0.5 text-[9px] tracking-[0.15em] text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" /> LINKED
                      </span>
                    ) : (
                      <span className="hud-text inline-flex items-center gap-1 rounded-full border border-cyan-300/20 px-2 py-0.5 text-[9px] tracking-[0.15em] text-cyan-100/40">
                        <XCircle className="h-3 w-3" /> NOT LINKED
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400">{s.tagline}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {s.connected && (
                    <button
                      type="button"
                      onClick={() => void verify(s.service)}
                      disabled={busy === s.service}
                      aria-label={`Verify ${s.name} link`}
                      className="hud-text flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-300/25 bg-cyan-300/8 text-cyan-200 hover:bg-cyan-300/20 disabled:opacity-50"
                    >
                      <RefreshCw className={cn("h-4 w-4", busy === s.service && "animate-spin")} />
                    </button>
                  )}
                  {s.connected ? (
                    <button
                      type="button"
                      onClick={() => void disconnect(s.service)}
                      disabled={busy === s.service}
                      className="hud-text flex h-9 items-center gap-1.5 rounded-lg border border-red-300/25 bg-red-300/8 px-3 text-[10px] tracking-[0.15em] text-red-300 hover:bg-red-300/15 disabled:opacity-50"
                    >
                      <Unlink className="h-3.5 w-3.5" /> UNLINK
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setLinking(expanded ? null : s.service)}
                      className="hud-text flex h-9 items-center gap-1.5 rounded-lg border border-cyan-300/30 bg-cyan-300/10 px-3 text-[10px] tracking-[0.15em] text-cyan-200 hover:bg-cyan-300/20"
                    >
                      <Link2 className="h-3.5 w-3.5" /> LINK
                    </button>
                  )}
                </div>
              </div>

              {s.connected && (
                <p className="hud-text mt-2 text-[10px] tracking-[0.12em] text-emerald-200/50">
                  TOOLS: {s.tools.join(" · ").toUpperCase()}
                </p>
              )}

              {expanded && !s.connected && (
                <div className="mt-3 space-y-2 border-t border-cyan-300/10 pt-3">
                  {s.fields.length === 0 && (
                    <p className="text-xs text-slate-400">No credential needed — linking is instant.</p>
                  )}
                  {s.fields.map((f) => (
                    <div key={f.key}>
                      <label htmlFor={`${s.service}-${f.key}`} className="hud-text mb-1 block text-[10px] tracking-[0.15em] text-cyan-100/60">
                        {f.label.toUpperCase()}
                      </label>
                      <input
                        id={`${s.service}-${f.key}`}
                        type={f.secret ? "password" : "text"}
                        value={values[`${s.service}:${f.key}`] ?? ""}
                        onChange={(e) => setValues((prev) => ({ ...prev, [`${s.service}:${f.key}`]: e.target.value }))}
                        placeholder={f.placeholder}
                        autoComplete="off"
                        className="h-10 w-full rounded-lg border border-cyan-300/20 bg-black/40 px-3 text-sm text-cyan-50 placeholder:text-cyan-100/30 focus:border-cyan-300/50 focus:outline-none"
                      />
                      {f.hint && <p className="mt-1 text-[10px] text-cyan-100/35">{f.hint}</p>}
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void connect(s.service)}
                      disabled={busy === s.service}
                      className="hud-text flex h-10 items-center gap-1.5 rounded-lg border border-cyan-300/30 bg-cyan-300/10 px-4 text-xs text-cyan-200 hover:bg-cyan-300/20 disabled:opacity-50"
                    >
                      {busy === s.service ? "LINKING…" : "AUTHORIZE LINK"}
                    </button>
                    <a
                      href={s.docsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hud-text inline-flex h-10 items-center gap-1 text-[10px] tracking-[0.15em] text-cyan-100/50 underline-offset-4 hover:text-cyan-200 hover:underline"
                    >
                      <ExternalLink className="h-3 w-3" /> GET CREDENTIALS
                    </a>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
