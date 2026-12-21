import type { Locator, Page } from "@playwright/test";

/** Pause for `ms` milliseconds (a deliberate beat so viewers can read the screen). */
export function hold(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Type text with a human cadence. With a locator the text goes into that element
 * (it is focused first); with a page it goes to whatever has focus (for example a ttyd terminal).
 * `cps` is characters per second (default 14).
 */
export async function typeHuman(target: Locator | Page, text: string, cps = 14): Promise<void> {
  const delay = Math.max(1, Math.round(1000 / cps));
  if ("keyboard" in target) {
    await target.keyboard.type(text, { delay });
  } else {
    await target.pressSequentially(text, { delay });
  }
}

/** True only when the demo is being recorded (env DEMO_RECORD=1, set by `rdk record`). Specs use it to skip themselves in CI. */
export function isRecording(): boolean {
  return process.env.DEMO_RECORD === "1";
}

function timelineOf(page: Page): { ffStart(f: number): void; ffEnd(): void } {
  const t = (page as any).__rdk?.timeline;
  if (!t) throw new Error("fastForward/normalSpeed: the page was not created by the rhoai-demo-kit `test` fixture");
  return t;
}

/**
 * Mark the start of a sped-up stretch (agent thinking, builds, long installs). `rdk render` plays the
 * span at `factor` times speed, shows a "sped up" badge and keeps the caption of the active step on screen.
 * Pair with normalSpeed(); a segment still open when the act ends is closed automatically.
 */
export function fastForward(page: Page, factor = 8): void {
  timelineOf(page).ffStart(factor);
}

/** End the sped-up stretch started by fastForward(). */
export function normalSpeed(page: Page): void {
  timelineOf(page).ffEnd();
}
