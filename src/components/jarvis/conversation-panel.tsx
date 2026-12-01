"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Eraser, Mic, MicOff, Square } from "lucide-react";
import { useJarvis } from "@/hooks/jarvis/use-jarvis";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { tokenizeSpeechMarkers } from "@/lib/client/speech-markers";

function timeLabel(iso?: string) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

/** Render assistant text with Fish Audio expressive markers styled:
 * stage directions as dim italics, whisper as small dim text, phoneme
 * hints hidden from the readable transcript. */
function MarkedText({ content }: { content: string }) {
  const segments = tokenizeSpeechMarkers(content);
  if (segments.length === 0) return null;
  return (
    <>
      {segments.map((seg, i) => {
        if (seg.type === "direction") {
          return (
            <span key={i} className="italic text-cyan-200/45">
              ({seg.text})
            </span>
          );
        }
        if (seg.type === "whisper") {
          return (
            <span key={i} className="text-xs italic text-cyan-100/40">
              {seg.text}
            </span>
          );
        }
        if (seg.type === "phoneme") {
          return <span key={i} className="sr-only">{seg.text}</span>;
        }
        return <span key={i}>{seg.text}</span>;
      })}
    </>
  );
}



export function ConversationPanel({ compact = false }: { compact?: boolean }) {
  const { messages, status, isRecording, recordingSecs, micPermission, sendText, toggleRecording, stopSpeaking, clearActiveConversation, speakingText } = useJarvis();
  const [input, setInput] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();

  const busy = status === "processing" || status === "thinking";
  const lastMsg = messages[messages.length - 1];
  const streamingContent = busy && lastMsg?.role === "assistant" && (lastMsg.content?.length ?? 0) > 0;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, speakingText, messages[messages.length - 1]?.content]);

  const submit = () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    void sendText(text);
  };

  const onMic = () => {
    if (micPermission === "denied") {
      toast({
        title: "Microphone blocked",
        description: "Grant microphone permission in your browser to use voice input.",
        variant: "destructive",
      });
      return;
    }
    if (micPermission === "unavailable") {
      toast({
        title: "Voice input unavailable",
        description: "This browser does not support microphone capture.",
        variant: "destructive",
      });
      return;
    }
    toggleRecording();
  };

  return (
    <div className="glass-panel flex min-h-0 flex-1 flex-col rounded-xl">
      {/* messages */}
      <div className={cn("jarvis-scroll min-h-0 flex-1 space-y-3 overflow-y-auto p-3 sm:p-4", compact ? "max-h-[42dvh]" : "max-h-[calc(100dvh-24rem)] md:max-h-[calc(100vh-21rem)]")}>
        {messages.length === 0 && (
          <div className="flex h-full min-h-[140px] items-center justify-center text-center">
            <p className="hud-text max-w-xs text-xs leading-relaxed text-cyan-100/40">
              SAY OR TYPE A COMMAND TO BEGIN. EXAMPLES: &quot;GOOD MORNING JARVIS&quot; ·
              &quot;SEARCH THE WEB FOR TODAY'S AI NEWS&quot; · &quot;REMIND ME TO CALL THE OFFICE AT 3 PM&quot; ·
              &quot;HOW IS YOUR SYSTEM DOING, JARVIS?&quot;
            </p>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={cn("flex w-full", m.role === "user" ? "justify-end" : "justify-start")}>
            <div
              className={cn(
                "max-w-[86%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed",
                m.role === "user" && "border border-cyan-300/25 bg-cyan-300/10 text-cyan-50",
                m.role === "assistant" && "border border-white/10 bg-white/[0.045] text-slate-100",
                m.role === "system" && "border border-red-400/30 bg-red-500/10 text-red-200 text-xs"
              )}
            >
              <div className="mb-1 flex items-center gap-2">
                <span className="hud-text text-[10px] uppercase tracking-widest text-cyan-200/50">
                  {m.role === "user" ? "YOU" : m.role === "assistant" ? "JARVIS" : "SYSTEM"}
                </span>
                {m.createdAt && <span className="text-[10px] text-slate-500">{timeLabel(m.createdAt)}</span>}
              </div>
              <div className="whitespace-pre-wrap break-words">
                {m.role === "assistant" ? <MarkedText content={m.content} /> : m.content}
                {m.pending && <span className="ml-0.5 inline-block h-4 w-2 animate-pulse bg-cyan-300/70 align-middle" />}
              </div>
            </div>
          </div>
        ))}
        {busy && !streamingContent && (
          <div className="flex justify-start">
            <div className="hud-text flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.045] px-3.5 py-2.5 text-xs text-cyan-200/70">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-300" />
              REASONING…
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* input controls */}
      <div className="border-t border-cyan-400/10 p-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onMic}
            aria-label={isRecording ? "Stop recording" : "Start recording"}
            className={cn(
              "flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-all",
              isRecording
                ? "bg-emerald-400 text-black shadow-[0_0_24px_rgba(52,211,153,0.6)]"
                : "border border-cyan-300/30 bg-cyan-300/10 text-cyan-200 hover:bg-cyan-300/20"
            )}
          >
            {isRecording ? <Square className="h-4 w-4" /> : micPermission === "denied" ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          {isRecording && (
            <span className="hud-text text-xs text-emerald-300">{recordingSecs}s — SPEAK NOW</span>
          )}

          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            placeholder={isRecording ? "Listening…" : "Type a command for JARVIS…"}
            disabled={busy}
            aria-label="Message input"
            className="h-11 min-w-0 flex-1 rounded-full border border-cyan-300/20 bg-black/40 px-4 text-sm text-cyan-50 placeholder:text-cyan-100/30 focus:border-cyan-300/50 focus:outline-none disabled:opacity-50"
          />

          {status === "speaking" ? (
            <button
              type="button"
              onClick={stopSpeaking}
              aria-label="Stop speaking"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-amber-300/40 bg-amber-300/10 text-amber-200 hover:bg-amber-300/20"
            >
              <Square className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={busy || !input.trim()}
              aria-label="Send message"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-cyan-300 text-black shadow-[0_0_18px_var(--hud-glow)] transition hover:bg-cyan-200 disabled:opacity-40"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={clearActiveConversation}
            aria-label="Clear current conversation view"
            title="Clear conversation"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
          >
            <Eraser className="h-4 w-4" />
          </button>
        </div>
        {isRecording && (
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-black/40">
            <div className="h-full w-full origin-left animate-pulse bg-emerald-400/80" />
          </div>
        )}
      </div>
    </div>
  );
}
