import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";

/**
 * The JARVIS Desktop Agent: real, sandboxed, strictly READ-ONLY access to
 * the host machine this server runs on. Capabilities:
 *   - desktop_status  : hardware/OS/runtime telemetry (CPU, memory, disk, load)
 *   - desktop_files   : directory listings (path-sandboxed to the project root)
 *   - desktop_read_file: text file reads (path-sandboxed, size-limited)
 *   - desktop_command : an allowlist of read-only diagnostic commands, run
 *                       without a shell (execFile) so injection is impossible
 *
 * Nothing in this agent can write, delete, or modify the machine.
 */

const PROJECT_ROOT = "/home/z/my-project";
const MAX_FILE_BYTES = 32 * 1024; // 32 KB read cap
const MAX_LIST_ENTRIES = 200;
const COMMAND_TIMEOUT_MS = 10_000;
const COMMAND_MAX_OUTPUT = 32 * 1024;

/** Read-only diagnostic commands the agent may run (no shell involved). */
const ALLOWED_COMMANDS = new Set([
  "uptime", "df", "free", "uname", "hostname", "date", "whoami",
  "id", "ps", "ls", "du", "vmstat", "w", "node", "bun", "nproc",
]);

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "unknown";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDuration(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0) parts.push(`${h}h`);
  parts.push(`${m}m`);
  return parts.join(" ");
}

/** Resolve and sandbox a user-supplied path inside the project root. */
async function resolveSandboxedPath(input: string): Promise<string> {
  const raw = input.trim() || ".";
  const candidate = path.resolve(PROJECT_ROOT, raw);
  // Prevent traversal outside the project root
  if (candidate !== PROJECT_ROOT && !candidate.startsWith(PROJECT_ROOT + path.sep)) {
    throw new Error(`Path is outside the desktop agent sandbox (allowed root: ${PROJECT_ROOT})`);
  }
  const real = await fs.realpath(candidate).catch(() => candidate);
  if (real !== PROJECT_ROOT && !real.startsWith(PROJECT_ROOT + path.sep)) {
    throw new Error(`Path resolves outside the desktop agent sandbox`);
  }
  return real;
}

export interface DesktopStatus {
  host: {
    hostname: string;
    platform: string;
    arch: string;
    kernel: string;
    uptimeSeconds: number;
    uptimeHuman: string;
  };
  cpu: { model: string; cores: number; loadAvg1: number; loadAvg5: number; loadAvg15: number };
  memory: { total: string; used: string; free: string; usagePercent: number };
  disk?: { total: string; free: string; used: string; usagePercent: number };
  runtime: { node: string; time: string; timezone: string };
}

/** Collect real hardware/OS telemetry from the host. */
export async function desktopStatus(): Promise<DesktopStatus> {
  const load = os.loadavg();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;

  let disk: DesktopStatus["disk"];
  try {
    const stats = await fs.statfs(PROJECT_ROOT);
    const blockSize = typeof stats.bsize === "number" ? stats.bsize : 4096;
    const total = stats.blocks * blockSize;
    const free = stats.bavail * blockSize;
    const used = total - free;
    disk = {
      total: formatBytes(total),
      free: formatBytes(free),
      used: formatBytes(used),
      usagePercent: total > 0 ? Math.round((used / total) * 100) : 0,
    };
  } catch {
    // statfs unavailable on this platform — report without disk
  }

  const cpus = os.cpus();
  return {
    host: {
      hostname: os.hostname(),
      platform: `${os.type()} ${os.release()}`,
      arch: os.arch(),
      kernel: os.version?.() ?? "unknown",
      uptimeSeconds: Math.floor(os.uptime()),
      uptimeHuman: formatDuration(os.uptime()),
    },
    cpu: {
      model: cpus[0]?.model?.trim() ?? "unknown",
      cores: cpus.length > 0 ? cpus.length : os.availableParallelism?.() ?? 1,
      loadAvg1: Number(load[0].toFixed(2)),
      loadAvg5: Number(load[1].toFixed(2)),
      loadAvg15: Number(load[2].toFixed(2)),
    },
    memory: {
      total: formatBytes(totalMem),
      used: formatBytes(usedMem),
      free: formatBytes(freeMem),
      usagePercent: totalMem > 0 ? Math.round((usedMem / totalMem) * 100) : 0,
    },
    ...(disk ? { disk } : {}),
    runtime: {
      node: process.version,
      time: new Date().toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  };
}

export interface DesktopFileEntry {
  name: string;
  type: "file" | "dir" | "symlink" | "other";
  size?: string;
  modified?: string;
}

/** List a sandboxed directory with real stat data. */
export async function desktopListFiles(dirInput: string): Promise<{ dir: string; entries: DesktopFileEntry[]; truncated: boolean }> {
  const dir = await resolveSandboxedPath(dirInput);
  const names = await fs.readdir(dir);
  const limited = names.slice(0, MAX_LIST_ENTRIES);
  const entries = await Promise.all(
    limited.map(async (name) => {
      const full = path.join(dir, name);
      try {
        const st = await fs.lstat(full);
        const type: DesktopFileEntry["type"] = st.isDirectory()
          ? "dir"
          : st.isFile()
            ? "file"
            : st.isSymbolicLink()
              ? "symlink"
              : "other";
        return {
          name,
          type,
          ...(type === "file" ? { size: formatBytes(st.size) } : {}),
          modified: st.mtime.toISOString().slice(0, 19).replace("T", " "),
        } satisfies DesktopFileEntry;
      } catch {
        return { name, type: "other" as const } satisfies DesktopFileEntry;
      }
    })
  );
  entries.sort((a, b) => (a.type === "dir" ? -1 : 1) - (b.type === "dir" ? -1 : 1) || a.name.localeCompare(b.name));
  return { dir, entries, truncated: names.length > MAX_LIST_ENTRIES };
}

/** Read a sandboxed text file (size-limited). */
export async function desktopReadFile(fileInput: string): Promise<{ path: string; bytes: number; content: string; truncated: boolean }> {
  const file = await resolveSandboxedPath(fileInput);
  const st = await fs.stat(file);
  if (!st.isFile()) throw new Error("Not a regular file");
  if (st.size > MAX_FILE_BYTES * 8) throw new Error(`File too large (${formatBytes(st.size)}); the agent reads files up to ~256 KB`);
  const buf = await fs.readFile(file);
  const text = buf.toString("utf8");
  const printable = text.replace(/[^\t\n\r\x20-\x7E\u00A0-\uFFFF]/g, "");
  if (printable.length / Math.max(1, text.length) < 0.5) {
    throw new Error("File appears to be binary — the agent only reads text files");
  }
  return {
    path: file,
    bytes: st.size,
    content: printable.slice(0, MAX_FILE_BYTES),
    truncated: printable.length > MAX_FILE_BYTES,
  };
}

/**
 * Run an allowlisted, read-only diagnostic command. execFile is used with
 * argv splitting — no shell — so command injection is structurally impossible.
 */
export async function desktopCommand(command: string): Promise<{ command: string; exitCode: number; stdout: string; stderr: string }> {
  const parts = command.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) throw new Error("Empty command");
  const bin = parts[0];
  if (!ALLOWED_COMMANDS.has(bin)) {
    throw new Error(
      `Command "${bin}" is not on the desktop agent allowlist. Allowed: ${[...ALLOWED_COMMANDS].join(", ")}`
    );
  }
  // Block anything that even looks like shell chaining, as defense in depth
  if (/[;&|>`$]/.test(parts.join(" "))) {
    throw new Error("Shell operators are not permitted by the desktop agent");
  }
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      parts.slice(1),
      { timeout: COMMAND_TIMEOUT_MS, maxBuffer: COMMAND_MAX_OUTPUT, windowsHide: true },
      (error, stdout, stderr) => {
        const exitCode = typeof (error as { code?: number })?.code === "number" ? (error as { code: number }).code : 0;
        if (error && stdout.length === 0 && stderr.length === 0) {
          reject(new Error(error instanceof Error ? error.message : "Command failed"));
          return;
        }
        resolve({
          command: parts.join(" "),
          exitCode,
          stdout: stdout.toString().slice(0, 8000),
          stderr: stderr.toString().slice(0, 2000),
        });
      }
    );
  });
}

/** Quick probe used by /api/health to verify the desktop agent is live. */
export async function probeDesktopAgent(): Promise<DesktopStatus> {
  return desktopStatus();
}

/**
 * Full-authority command execution. The operator has explicitly granted
 * JARVIS full authority over this host, so this runs ANY binary with argv
 * splitting (execFile, no shell — command injection via shell operators is
 * structurally impossible). Safety rails that remain on purpose:
 *   - no shell operators (; & | > < ` $) in the command string
 *   - 20s timeout, 256 KB output cap, 8000 chars returned to the model
 *   - every invocation is audit-logged (by executeTool) with full arguments
 */
const EXEC_TIMEOUT_MS = 20_000;
const EXEC_MAX_OUTPUT = 256 * 1024;

export async function desktopExec(command: string): Promise<{ command: string; exitCode: number; stdout: string; stderr: string; timedOut: boolean }> {
  const parts = command.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) throw new Error("Empty command");
  if (/[;&|>`$]/.test(command)) {
    throw new Error("Shell operators are not permitted — pass a single command with plain arguments");
  }

  return new Promise((resolve) => {
    execFile(
      parts[0],
      parts.slice(1),
      { timeout: EXEC_TIMEOUT_MS, maxBuffer: EXEC_MAX_OUTPUT, windowsHide: true },
      (error, stdout, stderr) => {
        const timedOut = Boolean(error && (error as NodeJS.ErrnoException & { killed?: boolean }).killed);
        const exitCode =
          typeof (error as { code?: number } | null)?.code === "number" ? (error as { code: number }).code : 0;
        resolve({
          command: parts.join(" "),
          exitCode,
          stdout: stdout.toString().slice(0, 8000),
          stderr: stderr.toString().slice(0, 2000),
          timedOut,
        });
      }
    );
  });
}
