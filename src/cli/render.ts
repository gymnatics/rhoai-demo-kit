import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { validateStoryboardFile } from "./validate.js";
import { CAPTION_BOTTOM_PX } from "../recorder/layout.js";
import { FF_OPEN_END, checkSegments, mergeSegments } from "./ffplan.js";
import type { FastForwardSegment } from "../recorder/storyboard.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const HELP = `rdk render - burn captions into act recordings and produce <demo>-<version>.mp4 + .srt

Usage: rdk render [options]
  --storyboard FILE   storyboard.yaml            (default recording/storyboard.yaml)
  --demo-yaml FILE    supplies name and version  (default demo.yaml)
  --name N --version V   override demo.yaml
  --out DIR           output dir                 (default recording/out)
  --raw DIR           raw act videos <act>.webm|mp4|mkv  (default <out>/raw)
  --timeline DIR      <act>.json step timestamps (default <out>/timeline)
  --min S --max S     required duration range in seconds (default: sum of parts +-0.5)
  --card-seconds S    title/end card length      (default 5)
  --logo FILE         optional local logo image for the cards (never commit it)
  --no-publish        do not copy to \${RDK_DEMOVIDEOS:-~/DemoVideos}/<demo>/<version>/

Requires: ffmpeg + ffprobe, and Playwright chromium (npx playwright install chromium).
Timeline file: {"steps":[{"id":"<step id>","t_start":<seconds from act video start>}],
               "ff":[{"t_start":<s>,"t_end":<s>,"factor":<n>}]}   (ff optional: spans played faster with a badge)
Storyboard fast_forward: <factor> on an act or a step also speeds that span (recorded ff segments win).
Writes <out>/<demo>-<version>.mp4, .srt and <demo>-<version>-sheet.png (contact sheet, not published).
`;

interface Opts {
  storyboard: string;
  demoYaml: string;
  name?: string;
  version?: string;
  out: string;
  raw?: string;
  timeline?: string;
  min?: string;
  max?: string;
  cardSeconds: string;
  logo?: string;
  publish: boolean;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
const multi = (s: string) => esc(s).replace(/\n/g, "<br>");

function fontCss(): string {
  const req = createRequire(import.meta.url);
  const pkg = dirname(req.resolve("@fontsource/red-hat-display/package.json"));
  let css = "";
  for (const w of [400, 700]) {
    const f = join(pkg, "files", `red-hat-display-latin-${w}-normal.woff2`);
    const b64 = readFileSync(f).toString("base64");
    css += `@font-face{font-family:'Red Hat Display';font-weight:${w};src:url(data:font/woff2;base64,${b64}) format('woff2');}\n`;
  }
  return css;
}

function fill(tpl: string, vars: Record<string, string>): string {
  // single pass so substituted text is never re-scanned for placeholders
  return tpl.replace(/\{\{([A-Z_]+)\}\}/g, (_m, k: string) => vars[k] ?? "");
}

function logoTag(path?: string): string {
  if (!path) return "";
  const ext = extname(path).slice(1).toLowerCase();
  const mime = ext === "svg" ? "image/svg+xml" : `image/${ext === "jpg" ? "jpeg" : ext}`;
  return `<img class="logo" src="data:${mime};base64,${readFileSync(path).toString("base64")}">`;
}
const extname = (p: string) => (p.includes(".") ? p.slice(p.lastIndexOf(".")) : "");

const fmtFactor = (f: number) => String(Math.round(f * 100) / 100);
const badgeKey = (f: number) => fmtFactor(f).replace(".", "_");

function findRaw(rawDir: string, act: string): string | undefined {
  for (const ext of ["webm", "mp4", "mkv", "mov"]) {
    const p = join(rawDir, `${act}.${ext}`);
    if (existsSync(p)) return p;
  }
  return undefined;
}

export async function renderCmd(args: string[]): Promise<number> {
  const o: Opts = {
    storyboard: "recording/storyboard.yaml",
    demoYaml: "demo.yaml",
    out: "recording/out",
    cardSeconds: "5",
    publish: true,
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const v = () => {
      if (i + 1 >= args.length) throw new Error(`rdk render: ${a} needs a value`);
      return args[++i];
    };
    switch (a) {
      case "--storyboard": o.storyboard = v(); break;
      case "--demo-yaml": o.demoYaml = v(); break;
      case "--name": o.name = v(); break;
      case "--version": o.version = v(); break;
      case "--out": o.out = v(); break;
      case "--raw": o.raw = v(); break;
      case "--timeline": o.timeline = v(); break;
      case "--min": o.min = v(); break;
      case "--max": o.max = v(); break;
      case "--card-seconds": o.cardSeconds = v(); break;
      case "--logo": o.logo = v(); break;
      case "--no-publish": o.publish = false; break;
      case "-h": case "--help": console.log(HELP); return 0;
      default: console.error(`rdk render: unknown option ${a}\n\n${HELP}`); return 2;
    }
  }
  const rawDir = o.raw ?? join(o.out, "raw");
  const tlDir = o.timeline ?? join(o.out, "timeline");

  if (!o.name || !o.version) {
    if (!existsSync(o.demoYaml)) {
      console.error(`rdk render: ${o.demoYaml} not found (use --name/--version)`);
      return 2;
    }
    const d: any = parse(readFileSync(o.demoYaml, "utf8"));
    o.name = o.name ?? d.name;
    o.version = o.version ?? d.version;
  }

  if (!existsSync(o.storyboard)) {
    console.error(`rdk render: storyboard ${o.storyboard} not found`);
    return 2;
  }
  const sbErrors = validateStoryboardFile(o.storyboard);
  if (sbErrors.length) {
    sbErrors.forEach((e) => console.error(e));
    return 1;
  }
  const sb: any = parse(readFileSync(o.storyboard, "utf8"));

  // Resolve inputs first so a missing recording fails before the browser starts.
  const plan: string[] = [];
  const work = mkdtempSync(join(tmpdir(), "rdk-render-"));
  mkdirSync(join(work, "cards"));
  mkdirSync(join(work, "captions"));
  const badgeFactors = new Set<number>();
  const jobs: Array<{ file: string; tpl: string; vars: Record<string, string>; transparent: boolean }> = [];
  const font = fontCss();
  const tplDir = join(root, "render", "templates");
  const tpl = (n: string) => readFileSync(join(tplDir, n), "utf8");

  for (const act of sb.acts as any[]) {
    const raw = findRaw(rawDir, act.id);
    if (!raw) {
      console.error(`rdk render: no raw video for act '${act.id}' in ${rawDir}`);
      return 1;
    }
    const tlFile = join(tlDir, `${act.id}.json`);
    if (!existsSync(tlFile)) {
      console.error(`rdk render: timeline ${tlFile} not found`);
      return 1;
    }
    const tl: any = JSON.parse(readFileSync(tlFile, "utf8"));
    const starts = new Map<string, number>();
    for (const s of tl.steps ?? []) starts.set(s.id, Number(s.t_start));
    plan.push(["ACT", act.id, resolve(raw)].join("\t"));
    let prev = -1;
    const stepStarts: number[] = [];
    for (const step of act.steps as any[]) {
      const t = starts.get(step.id);
      if (t === undefined || !Number.isFinite(t)) {
        console.error(`rdk render: timeline ${act.id}.json has no t_start for step '${step.id}'`);
        return 1;
      }
      if (t < prev) {
        console.error(`rdk render: step '${step.id}' starts before the previous step in act '${act.id}'`);
        return 1;
      }
      prev = t;
      stepStarts.push(t);
      const base = join(work, "captions", `${act.id}__${step.id}`);
      writeFileSync(`${base}.txt`, `${step.caption}\n`);
      jobs.push({
        file: `${base}.png`,
        tpl: tpl("caption.html"),
        vars: {
          FONT_CSS: font,
          CAPTION: multi(step.caption),
          BOTTOM: String(CAPTION_BOTTOM_PX),
          KIND: step.kind === "explain" ? "explain" : "",
          ICON: step.kind === "explain" ? '<span class="ico">i</span>' : "",
        },
        transparent: true,
      });
      plan.push(["STEP", act.id, step.id, String(t), `${base}.png`, `${base}.txt`, String(step.min_hold ?? 0)].join("\t"));
    }
    // Sped-up spans: recorded in the timeline, plus declared `fast_forward` on steps and the act.
    let segs: FastForwardSegment[];
    try {
      segs = checkSegments((tl.ff ?? []) as FastForwardSegment[], `timeline ${act.id}.json`);
      const declared: FastForwardSegment[] = [];
      (act.steps as any[]).forEach((step, i) => {
        if (step.fast_forward) {
          declared.push({ t_start: stepStarts[i], t_end: i + 1 < stepStarts.length ? stepStarts[i + 1] : FF_OPEN_END, factor: step.fast_forward });
        }
      });
      segs = mergeSegments(segs, declared.filter((d) => d.t_end > d.t_start));
      if (act.fast_forward) segs = mergeSegments(segs, [{ t_start: 0, t_end: FF_OPEN_END, factor: act.fast_forward }]);
    } catch (e) {
      console.error(`rdk render: ${(e as Error).message}`);
      return 1;
    }
    for (const g of segs) {
      badgeFactors.add(g.factor);
      plan.push(["FF", act.id, String(g.t_start), String(g.t_end), String(g.factor), join(work, "captions", `badge-${badgeKey(g.factor)}.png`)].join("\t"));
    }
  }
  for (const f of badgeFactors) {
    jobs.push({
      file: join(work, "captions", `badge-${badgeKey(f)}.png`),
      tpl: tpl("badge.html"),
      vars: { FONT_CSS: font, LABEL: `${fmtFactor(f)}\u00d7 sped up` },
      transparent: true,
    });
  }
  const logo = logoTag(o.logo);
  jobs.push({
    file: join(work, "cards", "title.png"),
    tpl: tpl("title.html"),
    vars: { FONT_CSS: font, LOGO: logo, TITLE: multi(sb.title), SUBTITLE: multi(sb.subtitle ?? "") },
    transparent: false,
  });
  const lines = ((sb.end_card?.lines ?? []) as string[]).map((l) => `<div class="line">${multi(l)}</div>`).join("");
  jobs.push({
    file: join(work, "cards", "end.png"),
    tpl: tpl("end.html"),
    vars: { FONT_CSS: font, LOGO: logo, LINES: lines, NOTE: multi(sb.end_card?.note ?? "") },
    transparent: false,
  });
  writeFileSync(join(work, "plan.tsv"), plan.join("\n") + "\n");

  let chromium: any;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch {
    console.error("rdk render: @playwright/test is not installed (peer dependency)");
    return 1;
  }
  try {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      for (const j of jobs) {
        await page.setContent(fill(j.tpl, j.vars), { waitUntil: "load" });
        await page.evaluate(() => (document as any).fonts.ready);
        await page.screenshot({ path: j.file, omitBackground: j.transparent });
      }
    } finally {
      await browser.close();
    }
  } catch (e) {
    console.error(`rdk render: Playwright failed: ${(e as Error).message}\nTry: npx playwright install chromium`);
    return 1;
  }

  mkdirSync(o.out, { recursive: true });
  const sh = ["--work", work, "--out", resolve(o.out), "--name", o.name!, "--version", o.version!, "--card-seconds", o.cardSeconds];
  if (o.min) sh.push("--min", o.min);
  if (o.max) sh.push("--max", o.max);
  sh.push(o.publish ? "--publish" : "--no-publish");
  const r = spawnSync("bash", [join(root, "bin", "rdk-render.sh"), ...sh], { stdio: "inherit" });
  if (process.env.RDK_KEEP_WORK !== "1") rmSync(work, { recursive: true, force: true });
  else console.error(`work dir kept: ${work}`);
  return r.status ?? 2;
}

