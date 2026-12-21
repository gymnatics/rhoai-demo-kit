import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_STATE_FILE } from "../recorder/auth.js";
import { installMask, maskText } from "../recorder/mask.js";

const HELP = `rdk snap <url...> [--out DIR]
For each URL: open it with the saved login session (recording/.auth/state.json, from rdk login) and the same
masking the recorder uses, then write <DIR>/NN-<slug>.png and NN-<slug>.aria.yml (Playwright aria snapshot,
masked). Use it BEFORE writing a spec to find real roles and names. Default DIR recording/out/snap.`;

const slug = (u: string): string => {
  let p = "page";
  try { p = new URL(u).pathname; } catch { /* keep default */ }
  return p.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "root";
};

export async function snapCmd(args: string[]): Promise<number> {
  const urls: string[] = [];
  let out = "recording/out/snap";
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--out") out = args[++i] ?? "";
    else if (a === "-h" || a === "--help") { console.log(HELP); return 0; }
    else if (a.startsWith("-")) { console.error(`rdk snap: unknown option ${a}\n\n${HELP}`); return 2; }
    else urls.push(a);
  }
  if (!urls.length || !out) { console.error(HELP); return 2; }
  const state = process.env.RDK_AUTH_STATE ?? DEFAULT_STATE_FILE;
  let chromium: any;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch {
    console.error("rdk snap: @playwright/test is not installed (peer dependency)");
    return 1;
  }
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      ignoreHTTPSErrors: true,
      ...(existsSync(state) ? { storageState: state } : {}),
    });
    await installMask(ctx);
    const page = await ctx.newPage();
    let n = 0;
    for (const u of urls) {
      n++;
      const base = join(out, `${String(n).padStart(2, "0")}-${slug(u)}`);
      await page.goto(u, { waitUntil: "load", timeout: 60000 });
      await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
      await page.waitForTimeout(1000);
      await page.screenshot({ path: `${base}.png` });
      const aria = await page.locator("body").ariaSnapshot();
      writeFileSync(`${base}.aria.yml`, maskText(aria) + "\n");
      console.log(`${base}.png`);
    }
  } catch (e) {
    console.error(`rdk snap: ${maskText((e as Error).message.split("\n")[0])}`);
    return 1;
  } finally {
    await browser.close();
  }
  return 0;
}
