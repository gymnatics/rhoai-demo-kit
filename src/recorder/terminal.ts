import type { Page } from "@playwright/test";
import { fastForward, hold, normalSpeed, typeHuman } from "./beats.js";
import { CAPTION_STRIP_PX } from "./layout.js";
import { startTerm, type TermSession } from "./term.js";

export interface OpenTerminalOptions {
  /** Presenter rc sourced for the session (relative paths resolve against `cwd` or the current directory). */
  rcFile?: string;
  cwd?: string;
  env?: Record<string, string>;
  /** How long to wait for the first prompt (default 60 s; the rc may log in or call oc first). Throws if none appears. */
  firstPromptMs?: number;
  fontSize?: number;
  /**
   * Height in px of the bottom strip kept free of terminal text so `rdk render` captions never cover
   * the typing line. Default CAPTION_STRIP_PX (the caption bar's tallest size plus margin). 0 disables.
   */
  reserveBottomPx?: number;
}

export interface RunOptions {
  /** Reading time after the prompt returns (default 3000 ms). */
  readMs?: number;
  /** Upper cap for readMs so a long wait never freezes the video (default 7000 ms). */
  maxReadMs?: number;
  /** Fail when the prompt does not return within this time (default 300000 ms). */
  timeoutMs?: number;
}

export interface TerminalHandle {
  /** Type `cmd` like a person, press Enter, wait until the prompt returns, then hold for reading. Throws on timeout. */
  run(cmd: string, opts?: RunOptions): Promise<void>;
  /** Stop ttyd and delete the wrapper rc / stamp file. Call in a finally block. */
  stop(): void;
  /** Mark the start of a sped-up stretch in the act timeline (see fastForward in beats). */
  fastForward(factor?: number): void;
  normalSpeed(): void;
  readonly session: TermSession;
}

/**
 * Shrink ttyd's terminal container so it ends `px` above the bottom of the viewport, paint the freed strip
 * with the terminal background, and make xterm refit (so text wraps/scrolls above the strip).
 */
export async function reserveBottom(page: Page, px: number): Promise<void> {
  if (px <= 0) return;
  await page.evaluate((h) => {
    // First element with an opaque background, walking from the xterm viewport up to the document.
    let bg = "";
    for (let e = document.querySelector(".xterm-viewport") as HTMLElement | null; e && !bg; e = e.parentElement) {
      const c = getComputedStyle(e).backgroundColor;
      if (c && c !== "transparent" && !/rgba\(.*,\s*0\)$/.test(c)) bg = c;
    }
    if (!bg) bg = "#2b2b2b";
    const st = document.createElement("style");
    st.id = "__rdk_reserve__";
    st.textContent = `html,body{background:${bg} !important;margin:0;overflow:hidden}` +
      `#terminal-container,.terminal-container{height:calc(100vh - ${h}px) !important;box-sizing:border-box}`;
    document.head.appendChild(st);
    window.dispatchEvent(new Event("resize"));
  }, px);
  await page.waitForTimeout(400);
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForTimeout(300);
}

/**
 * Start a presenter terminal (ttyd with a prompt stamp) in `page`, wait for its first prompt, reserve the
 * caption strip and focus it. The returned run() never types over a running command.
 */
export async function openTerminal(page: Page, opts: OpenTerminalOptions = {}): Promise<TerminalHandle> {
  const t = await startTerm({
    rcFile: opts.rcFile,
    cwd: opts.cwd,
    env: opts.env,
    fontSize: opts.fontSize,
    promptStamp: true,
  });
  try {
    await page.goto(t.url);
    await page.locator(".xterm-rows").first().waitFor({ timeout: 20000 });
    await reserveBottom(page, opts.reserveBottomPx ?? CAPTION_STRIP_PX);
    await page.locator(".xterm").first().click();
    // The rc may take a while (login, oc calls). Waiting for the first prompt also keeps its arrival from
    // looking like "the first command finished".
    const first = opts.firstPromptMs ?? 60_000;
    const deadline = Date.now() + first;
    while (Date.now() < deadline && t.promptCount() === 0) await page.waitForTimeout(250);
    if (t.promptCount() === 0) throw new Error(`terminal: no shell prompt within ${first} ms (check the rc file)`);
    await hold(1500);
  } catch (e) {
    t.stop();
    throw e;
  }
  return {
    session: t,
    stop: () => t.stop(),
    fastForward: (factor = 8) => fastForward(page, factor),
    normalSpeed: () => normalSpeed(page),
    async run(cmd, ro = {}) {
      const readMs = ro.readMs ?? 3000;
      const maxReadMs = ro.maxReadMs ?? 7000;
      const timeoutMs = ro.timeoutMs ?? 300_000;
      const before = t.promptCount();
      await typeHuman(page, cmd + "\n");
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline && t.promptCount() === before) await page.waitForTimeout(250);
      if (t.promptCount() === before) throw new Error(`terminal: command did not finish within ${timeoutMs} ms: ${cmd}`);
      await hold(Math.min(readMs, maxReadMs));
    },
  };
}
