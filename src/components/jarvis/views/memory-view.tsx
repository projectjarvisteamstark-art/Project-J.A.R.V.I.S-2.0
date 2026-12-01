"use client";

import { useCallback, useEffect, useState } from "react";
import { BrainCircuit, Plus, Trash2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

interface MemoryItem {
  id: string;
  category: string;
  content: string;
  importance: number;
  source: string;
  updatedAt: string;
}

const CATEGORIES = ["general", "preference", "project", "person", "task-context"];

export function MemoryView() {
  const { toast } = useToast();
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [content, setContent] = useState("");
  const [category, setCategory] = useState("general");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/memory");
      const data = await res.json();
      if (res.ok) setItems(data.memories ?? []);
    } catch {
      // empty state will show
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async () => {
    if (!content.trim()) return;
    try {
      const res = await fetch("/api/memory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, category }),
      });
      if (!res.ok) throw new Error("Save failed");
      setContent("");
      await load();
    } catch {
      toast({ title: "Could not save memory", variant: "destructive" });
    }
  };

  const remove = async (id: string) => {
    try {
      const res = await fetch(`/api/memory/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      setItems((prev) => prev.filter((m) => m.id !== id));
    } catch {
      toast({ title: "Could not delete memory", variant: "destructive" });
    }
  };

  return (
    <div className="glass-panel m-2 flex min-h-0 flex-1 flex-col rounded-xl p-4 md:m-3 md:p-6">
      <h2 className="hud-text mb-1 flex items-center gap-2 text-sm uppercase tracking-[0.2em] text-cyan-100">
        <BrainCircuit className="h-4 w-4 text-cyan-300" /> Long-Term Memory
      </h2>
      <p className="mb-4 text-xs leading-relaxed text-slate-400">
        JARVIS stores long-term memories only when explicitly asked. Inspect or delete anything below — you have full control.
      </p>

      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <input
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add()}
          placeholder="e.g. I prefer concise technical answers"
          aria-label="New memory content"
          className="h-10 min-w-0 flex-1 rounded-lg border border-cyan-300/20 bg-black/40 px-3 text-sm text-cyan-50 placeholder:text-cyan-100/30 focus:border-cyan-300/50 focus:outline-none"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label="Memory category"
          className="h-10 rounded-lg border border-cyan-300/20 bg-black/40 px-2 text-sm text-cyan-50 focus:outline-none"
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void add()}
          className="hud-text flex h-10 items-center justify-center gap-1.5 rounded-lg border border-cyan-300/30 bg-cyan-300/10 px-4 text-xs text-cyan-200 hover:bg-cyan-300/20"
        >
          <Plus className="h-3.5 w-3.5" /> REMEMBER
        </button>
      </div>

      <div className="jarvis-scroll max-h-96 flex-1 space-y-2 overflow-y-auto pr-1">
        {loading && <p className="hud-text text-xs text-cyan-100/40">SCANNING MEMORY BANKS…</p>}
        {!loading && items.length === 0 && (
          <p className="hud-text text-xs text-cyan-100/40">MEMORY BANK EMPTY. ASK JARVIS TO REMEMBER SOMETHING, OR ADD IT ABOVE.</p>
        )}
        {items.map((m) => (
          <div key={m.id} className="flex items-start gap-3 rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="hud-text rounded border border-cyan-300/20 bg-cyan-300/10 px-1.5 py-0.5 text-[9px] uppercase text-cyan-200/80">{m.category}</span>
                <span className="hud-text text-[9px] text-cyan-100/40">PRIORITY {m.importance}/5 · VIA {m.source.toUpperCase()}</span>
              </div>
              <p className="mt-1 break-words text-sm text-slate-200">{m.content}</p>
              <span className="hud-text text-[9px] text-cyan-100/30">{new Date(m.updatedAt).toLocaleString()}</span>
            </div>
            <button
              type="button"
              onClick={() => void remove(m.id)}
              aria-label="Delete memory"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-red-400/20 text-red-300/70 hover:bg-red-400/10"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
