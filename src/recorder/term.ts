import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer, connect } from "node:net";

export interface TermOptions {
  /** Bash rc file sourced for the session only (nothing is written to the user's profile). */
  rcFile?: string;
  /** Command argv to run instead of an interactive bash (for example ["bash","-c","echo hello; sleep 60"]). */
  command?: string[];
  /** Working directory of the session. */
  cwd?: string;
  /** Extra environment for the session. */
  env?: Record<string, string>;
  /** Fixed port; default is a free one. */
  port?: number;
  /** Terminal font size passed to xterm.js (default 20, readable at 1080p). */
  fontSize?: number;
}
export interface TermSession {
  url: string;
  port: number;
  stop(): void;
}

export const TTYD_HINT = "ttyd not found. Install it: macOS `brew install ttyd`, Fedora/RHEL `dnf install ttyd` (EPEL), Debian/Ubuntu `apt install ttyd`.";

export function ttydAvailable(): boolean {
  const r = spawnSync("ttyd", ["--version"], { stdio: "ignore" });
  return !r.error && r.status === 0;
}

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.once("error", rej);
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
  });
}

function waitListening(port: number, child: ChildProcess, timeoutMs = 10000): Promise<void> {
  const t0 = Date.now();
  return new Promise((res, rej) => {
    const tick = () => {
      if (child.exitCode !== null) return rej(new Error(`ttyd exited early (code ${child.exitCode})`));
      const c = connect(port, "127.0.0.1");
      c.once("connect", () => { c.destroy(); res(); });
      c.once("error", () => {
        c.destroy();
        if (Date.now() - t0 > timeoutMs) rej(new Error("ttyd did not start listening"));
        else setTimeout(tick, 100);
      });
    };
    tick();
  });
}

/**
 * Start ttyd bound to 127.0.0.1 only. The xterm.js DOM renderer is used so the mask observer
 * and the DOM snapshots can see the terminal text. The process is killed on stop() and on exit.
 */
export async function startTerm(opts: TermOptions = {}): Promise<TermSession> {
  if (!ttydAvailable()) throw new Error(TTYD_HINT);
  const port = opts.port ?? (await freePort());
  const cmd = opts.command ?? (opts.rcFile ? ["bash", "--rcfile", opts.rcFile, "-i"] : ["bash", "-i"]);
  const args = [
    "-i", "127.0.0.1", "-p", String(port), "-W",
    "-t", "rendererType=dom",
    "-t", `fontSize=${opts.fontSize ?? 20}`,
    "-t", "disableLeaveAlert=true",
    ...cmd,
  ];
  const child = spawn("ttyd", args, { stdio: "ignore", cwd: opts.cwd, env: { ...process.env, ...opts.env } });
  const stop = () => { if (child.exitCode === null) child.kill("SIGTERM"); };
  process.once("exit", stop);
  try {
    await waitListening(port, child);
  } catch (e) {
    stop();
    throw e;
  }
  return { url: `http://127.0.0.1:${port}/`, port, stop: () => { stop(); process.off("exit", stop); } };
}
