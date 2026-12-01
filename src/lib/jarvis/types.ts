// Shared types for the JARVIS brain

export type JarvisRole = "user" | "assistant" | "tool";

export interface ToolInvocation {
  tool: string;
  arguments: Record<string, unknown>;
  allowed: boolean;
  result: unknown;
}

export interface OrchestratorResult {
  reply: string;
  toolCalls: ToolInvocation[];
  iterations: number;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, { type: "string" | "number" | "boolean"; description: string; required?: boolean }>;
  permission: "low" | "medium" | "high";
  /** High-permission tools require explicit config flag to run */
  run: (args: Record<string, unknown>) => Promise<unknown>;
}

export interface ChatMessage {
  role: JarvisRole;
  content: string;
}

export const DEFAULT_SETTINGS: Record<string, string> = {
  voice: "fish:jarvis",
  speed: "0.95",
  speechEnabled: "true",
  wakeWordEnabled: "false",
  systemPromptExtra: "",
  addressAs: "Sir",
  timezone: "Asia/Dubai",
  handsControlEnabled: "false",
};

export const AVAILABLE_VOICES = [
  { id: "fish:jarvis", label: "JARVIS — Fish Audio reference voice (expressive, recommended)" },
  { id: "kazi", label: "KAZI — clear, precise" },
  { id: "xiaochen", label: "XIAOCHEN — calm, professional" },
  { id: "tongtong", label: "TONGTONG — warm, friendly" },
  { id: "chuichui", label: "CHUICHUI — lively" },
  { id: "douji", label: "DOUJI — natural, flowing" },
  { id: "luodo", label: "LUODO — expressive" },
];
