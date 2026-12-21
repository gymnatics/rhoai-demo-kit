import type { BrowserContext, Locator, Page } from "@playwright/test";
import { hold } from "./beats.js";

const HL_ID = "__rdk_highlight__";

// Runs inside the page. Boxes use position:fixed in viewport coordinates.
const HL_SCRIPT = `(() => {
  if (window.__rdkHl) return;
  window.__rdkHl = {
    box(r, label) {
      this.clear();
      const root = document.documentElement;
      if (!root) return;
      const d = document.createElement("div");
      d.id = "${HL_ID}";
      d.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;" +
        "border:4px solid #ee0000;border-radius:6px;box-shadow:0 0 0 3px rgba(238,0,0,.25);" +
        "left:" + (r.x - 6) + "px;top:" + (r.y - 6) + "px;width:" + (r.width + 12) + "px;height:" + (r.height + 12) + "px";
      if (label) {
        const l = document.createElement("span");
        l.textContent = label;
        l.style.cssText = "position:absolute;left:-4px;top:-34px;background:#ee0000;color:#fff;" +
          "font:700 18px/1 'Red Hat Text',Arial,sans-serif;padding:6px 10px;border-radius:4px;white-space:nowrap";
        d.appendChild(l);
      }
      root.appendChild(d);
    },
    clear() {
      document.querySelectorAll("#${HL_ID}").forEach((e) => e.remove());
    },
  };
})();`;

/** Install the overlay helper on every future navigation (and the current document). */
export async function installHighlight(target: BrowserContext | Page): Promise<void> {
  await target.addInitScript(HL_SCRIPT);
  const pages = "pages" in target ? target.pages() : [target];
  for (const p of pages) await p.evaluate(HL_SCRIPT).catch(() => undefined);
}

/** Draw a labelled box around the locator's bounding box. It stays in the DOM until clearHighlight. */
export async function highlight(page: Page, locator: Locator, label = ""): Promise<void> {
  await locator.first().scrollIntoViewIfNeeded();
  const r = await locator.first().boundingBox();
  if (!r) throw new Error("highlight: locator has no bounding box (not visible?)");
  await page.evaluate(HL_SCRIPT);
  await page.evaluate(([rect, text]) => (window as any).__rdkHl.box(rect, text), [r, label] as const);
}

export async function clearHighlight(page: Page): Promise<void> {
  await page.evaluate(HL_SCRIPT);
  await page.evaluate(() => (window as any).__rdkHl.clear());
}

/**
 * Highlight an element when it shows up within 4 s; otherwise just hold the beat (a real dashboard's DOM
 * can differ from the one the spec was written against). Always holds `ms` and clears the box.
 */
export async function softHighlight(page: Page, locator: Locator, label = "", ms = 3000): Promise<void> {
  try {
    await locator.first().waitFor({ timeout: 4000 });
    await highlight(page, locator.first(), label);
    await hold(ms);
    await clearHighlight(page);
  } catch {
    await hold(ms);
  }
}
