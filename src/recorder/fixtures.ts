import { test as base, type Page } from "@playwright/test";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { DEFAULT_STATE_FILE } from "./auth.js";
import { assertOutputDirSafe } from "./guard.js";
import { installHighlight } from "./highlight.js";
import { installMask, maskText, type MaskOptions } from "./mask.js";
import { TimelineLogger } from "./storyboard.js";

export interface RdkOptions {
  /** Output root (default env RDK_OUT or recording/out). */
  out?: string;
  /** Act id used for the video and timeline file names (default env RDK_ACT or the spec file name without .spec.ts). */
  act?: string;
  /** Mask rules (defaults on). */
  mask?: MaskOptions;
  /** storageState file (default env RDK_AUTH_STATE or recording/.auth/state.json, used when it exists). */
  storageState?: string;
}
export type StepFn = (id: string) => Promise<void>;

export const test = base.extend<{ rdk: RdkOptions; page: Page; step: StepFn }, {}>({
  rdk: [{}, { option: true }],
  // Overrides the built-in page: explicit recordVideo so the file name and start time are ours.
  page: async ({ browser, rdk }, use, testInfo) => {
    const out = rdk.out ?? process.env.RDK_OUT ?? "recording/out";
    const act = rdk.act ?? process.env.RDK_ACT ?? basename(testInfo.file).replace(/\.spec\.[cm]?[jt]s$/, "");
    const rawDir = join(out, "raw");
    assertOutputDirSafe(testInfo.project.outputDir, rawDir);
    mkdirSync(rawDir, { recursive: true });
    const state = rdk.storageState ?? process.env.RDK_AUTH_STATE ?? DEFAULT_STATE_FILE;
    const ctx = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      ignoreHTTPSErrors: true,
      recordVideo: { dir: rawDir, size: { width: 1920, height: 1080 } },
      ...(existsSync(state) ? { storageState: state } : {}),
    });
    await installMask(ctx, rdk.mask);
    await installHighlight(ctx);
    const t0 = performance.now();
    const page = await ctx.newPage();
    const timeline = new TimelineLogger(join(out, "timeline", `${act}.json`), t0);
    (page as any).__rdk = { out, act, timeline, mask: rdk.mask };
    try {
      await use(page);
    } finally {
      const video = page.video();
      await ctx.close();
      timeline.write();
      if (video) {
        const src = await video.path();
        const dest = join(rawDir, `${act}.webm`);
        rmSync(dest, { force: true });
        renameSync(src, dest);
      }
    }
  },
  step: async ({ page }, use) => {
    const s = (page as any).__rdk as { out: string; timeline: TimelineLogger; mask?: MaskOptions };
    await use(async (id: string) => {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`step id '${id}' must match ^[a-z0-9-]+$`);
      s.timeline.mark(id);
      const dir = join(s.out, "dom");
      mkdirSync(dir, { recursive: true });
      const txt = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
      writeFileSync(join(dir, `${id}.txt`), maskText(txt, s.mask));
    });
  },
});
export { expect } from "@playwright/test";
