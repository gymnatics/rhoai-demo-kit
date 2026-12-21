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
