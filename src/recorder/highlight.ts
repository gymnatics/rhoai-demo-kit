import type { BrowserContext, Locator, Page } from "@playwright/test";
import { hold } from "./beats.js";
import { CAPTION_STRIP_PX } from "./layout.js";

const HL_ID = "__rdk_highlight__";

// Runs inside the page. Boxes use position:fixed in viewport coordinates.
const HL_SCRIPT = `(() => {
  if (window.__rdkHl) return;
  window.__rdkHl = {
    raf: 0,
    make(label) {
      const d = document.createElement("div");
      d.id = "${HL_ID}";
      d.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;" +
        "border:4px solid #ee0000;border-radius:6px;box-shadow:0 0 0 3px rgba(238,0,0,.25);display:none";
      if (label) {
        const l = document.createElement("span");
        l.textContent = label;
        l.style.cssText = "position:absolute;left:-4px;top:-34px;background:#ee0000;color:#fff;" +
          "font:700 18px/1 'Red Hat Text',Arial,sans-serif;padding:6px 10px;border-radius:4px;white-space:nowrap";
        d.appendChild(l);
      }
      document.documentElement.appendChild(d);
      return d;
    },
    place(d, r) {
      d.style.left = (r.x - 6) + "px"; d.style.top = (r.y - 6) + "px";
      d.style.width = (r.width + 12) + "px"; d.style.height = (r.height + 12) + "px";
      d.style.display = "block";
    },
    box(r, label) {
      this.clear();
      if (!document.documentElement) return;
      this.place(this.make(label), r);
    },
    track(el, label) {
      this.clear();
      if (!document.documentElement) return;
      const d = this.make(label);
      const tick = () => {
        if (!el.isConnected) { d.style.display = "none"; }
        else {
          const r = el.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) d.style.display = "none"; else this.place(d, r);
        }
        this.raf = requestAnimationFrame(tick);
      };
      tick();
    },
    clear() {
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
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

async function waitStable(locator: Locator, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let prev = await locator.boundingBox();
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    const cur = await locator.boundingBox();
    if (prev && cur && prev.x === cur.x && prev.y === cur.y && prev.width === cur.width && prev.height === cur.height) return;
    prev = cur;
  }
}

/** Draw a labelled box that follows the element (scrolling, re-layout) until clearHighlight; hidden if the element is removed. */
export async function highlight(page: Page, locator: Locator, label = ""): Promise<void> {
  const target = locator.first();
  await target.scrollIntoViewIfNeeded();
  const vh = page.viewportSize()?.height ?? 1080;
  const r0 = await target.boundingBox();
  if (r0 && (r0.y + r0.height > vh - CAPTION_STRIP_PX - 20 || r0.y < 40)) {
    await target.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
  }
  await waitStable(target);
  if (!(await target.boundingBox())) throw new Error("highlight: locator has no bounding box (not visible?)");
  await page.evaluate(HL_SCRIPT);
  await target.evaluate((el, text) => (window as any).__rdkHl.track(el, text), label);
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
