"use client";

import { useCallback, useEffect, useState } from "react";
import { MessageSquare, Plus, Trash2, ArrowRight } from "lucide-react";
import { useJarvis } from "@/hooks/jarvis/use-jarvis";
import { useToast } from "@/hooks/use-toast";

interface ConversationItem {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export function ConversationsView() {
  const loadConversation = useJarvis((s) => s.loadConversation);
  const startNewConversation = useJarvis((s) => s.startNewConversation);
  const { toast } = useToast();
  const [items, setItems] = useState<ConversationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/conversations");
      const data = await res.json();
      if (res.ok) setItems(data.conversations ?? []);
    } catch {
      // list stays empty; error surfaced by empty-state text
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (id: string) => {
    try {
      const res = await fetch(`/api/conversations/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      setItems((prev) => prev.filter((c) => c.id !== id));
    } catch {
      toast({ title: "Could not delete conversation", variant: "destructive" });
    }
  };

  return (
    <div className="glass-panel m-2 flex min-h-0 flex-1 flex-col rounded-xl p-4 md:m-3 md:p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="hud-text flex items-center gap-2 text-sm uppercase tracking-[0.2em] text-cyan-100">
          <MessageSquare className="h-4 w-4 text-cyan-300" /> Conversation Archive
        </h2>
        <button
          type="button"
          onClick={() => {
            startNewConversation();
            useJarvis.getState().setView("dashboard");
          }}
          className="hud-text flex items-center gap-1.5 rounded-full border border-cyan-300/30 bg-cyan-300/10 px-3 py-1.5 text-xs text-cyan-200 hover:bg-cyan-300/20"
        >
          <Plus className="h-3.5 w-3.5" /> NEW SESSION
        </button>
      </div>

      <div className="jarvis-scroll max-h-96 flex-1 space-y-2 overflow-y-auto pr-1">
        {loading && <p className="hud-text text-xs text-cyan-100/40">LOADING ARCHIVE…</p>}
        {!loading && items.length === 0 && (
          <p className="hud-text text-xs text-cyan-100/40">NO STORED SESSIONS YET.</p>
        )}
        {items.map((c) => (
          <div key={c.id} className="group flex items-center gap-3 rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2.5 hover:border-cyan-300/25">
            <button
              type="button"
              onClick={() => loadConversation(c.id)}
              className="flex min-w-0 flex-1 flex-col text-left"
            >
              <span className="truncate text-sm text-slate-100">{c.title}</span>
              <span className="hud-text text-[10px] text-cyan-100/40">
                {new Date(c.updatedAt).toLocaleString()} · {c.messageCount} MESSAGES
              </span>
            </button>
            <button
              type="button"
              onClick={() => loadConversation(c.id)}
              aria-label={`Open conversation ${c.title}`}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-cyan-300/25 text-cyan-200 hover:bg-cyan-300/10"
            >
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void remove(c.id)}
              aria-label={`Delete conversation ${c.title}`}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-red-400/20 text-red-300/70 hover:bg-red-400/10"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
