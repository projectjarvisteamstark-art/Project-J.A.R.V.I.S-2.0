"use client";

import { useCallback, useEffect, useState } from "react";
import { BookOpen, Plus, Trash2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

interface NoteItem {
  id: string;
  title: string;
  content: string;
  updatedAt: string;
}

export function NotesView() {
  const { toast } = useToast();
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/notes");
      const data = await res.json();
      if (res.ok) setNotes(data.notes ?? []);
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
    if (!title.trim()) return;
    try {
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, content }),
      });
      if (!res.ok) throw new Error("Save failed");
      setTitle("");
      setContent("");
      await load();
    } catch {
      toast({ title: "Could not save note", variant: "destructive" });
    }
  };

  const remove = async (id: string) => {
    try {
      const res = await fetch(`/api/notes/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      setNotes((prev) => prev.filter((n) => n.id !== id));
    } catch {
      toast({ title: "Could not delete note", variant: "destructive" });
    }
  };

  return (
    <div className="glass-panel m-2 flex min-h-0 flex-1 flex-col rounded-xl p-4 md:m-3 md:p-6">
      <h2 className="hud-text mb-4 flex items-center gap-2 text-sm uppercase tracking-[0.2em] text-cyan-100">
        <BookOpen className="h-4 w-4 text-cyan-300" /> Notes
      </h2>

      <div className="mb-4 flex flex-col gap-2">
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Note title"
            aria-label="Note title"
            className="h-10 min-w-0 flex-1 rounded-lg border border-cyan-300/20 bg-black/40 px-3 text-sm text-cyan-50 placeholder:text-cyan-100/30 focus:border-cyan-300/50 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void add()}
            className="hud-text flex h-10 items-center justify-center gap-1.5 rounded-lg border border-cyan-300/30 bg-cyan-300/10 px-4 text-xs text-cyan-200 hover:bg-cyan-300/20"
          >
            <Plus className="h-3.5 w-3.5" /> SAVE NOTE
          </button>
        </div>
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Note content…"
          aria-label="Note content"
          rows={3}
          className="jarvis-scroll w-full rounded-lg border border-cyan-300/20 bg-black/40 px-3 py-2 text-sm text-cyan-50 placeholder:text-cyan-100/30 focus:border-cyan-300/50 focus:outline-none"
        />
      </div>

      <div className="jarvis-scroll max-h-96 flex-1 space-y-2 overflow-y-auto pr-1">
        {loading && <p className="hud-text text-xs text-cyan-100/40">LOADING NOTES…</p>}
        {!loading && notes.length === 0 && <p className="hud-text text-xs text-cyan-100/40">NO NOTES STORED.</p>}
        {notes.map((n) => (
          <div key={n.id} className="flex items-start gap-3 rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-100">{n.title}</p>
              <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-slate-400">{n.content}</p>
              <span className="hud-text text-[9px] text-cyan-100/30">{new Date(n.updatedAt).toLocaleString()}</span>
            </div>
            <button
              type="button"
              onClick={() => void remove(n.id)}
              aria-label="Delete note"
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
