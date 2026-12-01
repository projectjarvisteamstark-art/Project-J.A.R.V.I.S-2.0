"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Circle, NotebookPen, Plus, Trash2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

interface TaskItem {
  id: string;
  title: string;
  detail: string | null;
  dueAt: string | null;
  completed: boolean;
  createdAt: string;
}

export function TasksView() {
  const { toast } = useToast();
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [title, setTitle] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/tasks");
      const data = await res.json();
      if (res.ok) setTasks(data.tasks ?? []);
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
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, dueAt: dueAt || undefined }),
      });
      if (!res.ok) throw new Error("Save failed");
      setTitle("");
      setDueAt("");
      await load();
    } catch {
      toast({ title: "Could not create task", variant: "destructive" });
    }
  };

  const toggle = async (task: TaskItem) => {
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, completed: !t.completed } : t)));
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completed: !task.completed }),
      });
      if (!res.ok) throw new Error("Update failed");
    } catch {
      await load();
      toast({ title: "Could not update task", variant: "destructive" });
    }
  };

  const remove = async (id: string) => {
    try {
      const res = await fetch(`/api/tasks/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      setTasks((prev) => prev.filter((t) => t.id !== id));
    } catch {
      toast({ title: "Could not delete task", variant: "destructive" });
    }
  };

  const pending = tasks.filter((t) => !t.completed);

  return (
    <div className="glass-panel m-2 flex min-h-0 flex-1 flex-col rounded-xl p-4 md:m-3 md:p-6">
      <h2 className="hud-text mb-1 flex items-center gap-2 text-sm uppercase tracking-[0.2em] text-cyan-100">
        <NotebookPen className="h-4 w-4 text-cyan-300" /> Tasks &amp; Reminders
      </h2>
      <p className="mb-4 text-xs text-slate-400">
        {pending.length} pending. Ask JARVIS by voice to create or complete tasks — they land here.
      </p>

      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add()}
          placeholder="New task title"
          aria-label="New task title"
          className="h-10 min-w-0 flex-1 rounded-lg border border-cyan-300/20 bg-black/40 px-3 text-sm text-cyan-50 placeholder:text-cyan-100/30 focus:border-cyan-300/50 focus:outline-none"
        />
        <input
          type="datetime-local"
          value={dueAt}
          onChange={(e) => setDueAt(e.target.value)}
          aria-label="Task due date"
          className="h-10 rounded-lg border border-cyan-300/20 bg-black/40 px-3 text-sm text-cyan-50 focus:outline-none"
        />
        <button
          type="button"
          onClick={() => void add()}
          className="hud-text flex h-10 items-center justify-center gap-1.5 rounded-lg border border-cyan-300/30 bg-cyan-300/10 px-4 text-xs text-cyan-200 hover:bg-cyan-300/20"
        >
          <Plus className="h-3.5 w-3.5" /> ADD TASK
        </button>
      </div>

      <div className="jarvis-scroll max-h-96 flex-1 space-y-2 overflow-y-auto pr-1">
        {loading && <p className="hud-text text-xs text-cyan-100/40">SYNCING TASK LIST…</p>}
        {!loading && tasks.length === 0 && <p className="hud-text text-xs text-cyan-100/40">NO TASKS ON RECORD.</p>}
        {tasks.map((t) => (
          <div key={t.id} className="flex items-start gap-3 rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2.5">
            <button
              type="button"
              onClick={() => void toggle(t)}
              aria-label={t.completed ? "Mark pending" : "Complete task"}
              className="mt-0.5 shrink-0"
            >
              {t.completed ? <CheckCircle2 className="h-5 w-5 text-emerald-400" /> : <Circle className="h-5 w-5 text-cyan-300/50 hover:text-cyan-300" />}
            </button>
            <div className="min-w-0 flex-1">
              <p className={cn("text-sm break-words", t.completed ? "text-slate-500 line-through" : "text-slate-100")}>{t.title}</p>
              {t.detail && <p className="text-xs text-slate-400">{t.detail}</p>}
              {t.dueAt && (
                <span className="hud-text text-[10px] text-amber-300/70">
                  DUE {new Date(t.dueAt).toLocaleString([], { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" })}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void remove(t.id)}
              aria-label="Delete task"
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
