import { createServer, type Server } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect, hold, typeHuman, highlight, clearHighlight, softHighlight, login, startTerm, ttydAvailable, openTerminal, fastForward, normalSpeed, isRecording, CAPTION_STRIP_PX } from "../src/recorder/index.js";

// Everything is local: a tiny http server on 127.0.0.1, no network. Test values are built at runtime.
const OUT = mkdtempSync(join(tmpdir(), "rdk-rec-"));
const fakeHost = "apps." + "test-x." + "example.net";
const fakeToken = "sha256" + "~" + "A".repeat(20);
const secretValue = "s3" + "cret-" + Math.random().toString(36).slice(2);
const envName = "RDK_TEST_" + "CRED";

const LOGIN_FORM = `<html><body><form method="post" action="/login"><input id="username" name="username"><input id="password" type="password" name="password"><button type="submit">Sign in</button></form></body></html>`;
let server: Server;
let base = "";

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const u = req.url ?? "/";
    const html = (b: string) => { res.writeHead(200, { "content-type": "text/html" }); res.end(`<!doctype html><html><body style="font:28px sans-serif">${b}</body></html>`); };
    if (u.startsWith("/login") && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const ok = new URLSearchParams(body).get("password") === secretValue;
        res.writeHead(ok ? 302 : 200, ok ? { location: "/home", "set-cookie": "sid=abc123; Path=/" } : { "content-type": "text/html" });
        res.end(ok ? "" : LOGIN_FORM);
      });
    } else if (u.startsWith("/login")) {
      html(`<form method="post" action="/login"><input id="username" name="username"><input id="password" type="password" name="password"><button type="submit">Sign in</button></form>`);
    } else if (u.startsWith("/home")) html(`<h1 id="home">Home</h1>`);
    else html(`<h1 id="title">Recorder test</h1><p id="host">Console at https://console.${fakeHost}/ token ${fakeToken}</p><input id="inp"><button id="b">Go</button>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
test.afterAll(() => { server.close(); });

test.describe.serial("recorder", () => {
  test.describe("browser act", () => {
    test.use({ rdk: { out: OUT, act: "act-browser", storageState: join(OUT, "none.json") } });
    test("records two steps, a highlight and masks a hostname", async ({ page, step }) => {
      await page.goto(base + "/");
      await step("one");
      await hold(800);
      await highlight(page, page.locator("#host"), "masked");
      await expect(page.locator("#host")).toContainText("<apps-domain>");
      await expect(page.locator("#host")).not.toContainText("test-x");
      await expect(page.locator("#host")).toContainText("<redacted>");
      await hold(800);
      await step("two");
      await typeHuman(page.locator("#inp"), "hello", 30);
      await expect(page.locator("#inp")).toHaveValue("hello");
      await clearHighlight(page);
      await hold(800);
    });
  });

  test.describe("highlight tracking", () => {
    test.use({ rdk: { out: OUT, act: "act-hl", storageState: join(OUT, "none.json") } });
    test("the box follows its element through layout changes and scrolling, and hides when it is removed", async ({ page }) => {
      await page.goto(base + "/");
      await page.evaluate(() => { document.body.style.minHeight = "4000px"; });
      await highlight(page, page.locator("#host"), "tracked");
      const gap = async () => page.evaluate(() => {
        const b = document.getElementById("__rdk_highlight__")!.getBoundingClientRect();
        const e = document.getElementById("host")!.getBoundingClientRect();
        return Math.abs((b.y + 6) - e.y) + Math.abs((b.x + 6) - e.x);
      });
      expect(await gap()).toBeLessThan(2);
      await page.evaluate(() => {
        const filler = document.createElement("div");
        filler.style.height = "300px";
        document.body.insertBefore(filler, document.body.firstChild);
        window.scrollBy(0, 120);
      });
      await page.waitForTimeout(200);
      expect(await gap()).toBeLessThan(2);
      await page.evaluate(() => {
        const low = document.createElement("p");
        low.id = "low"; low.textContent = "near the bottom";
        low.style.cssText = "position:absolute;top:" + (window.scrollY + window.innerHeight - 60) + "px";
        document.body.appendChild(low);
      });
      await highlight(page, page.locator("#low"), "low");
      const lowBottom = await page.evaluate(() => document.getElementById("low")!.getBoundingClientRect().bottom);
      expect(lowBottom).toBeLessThanOrEqual(1080 - CAPTION_STRIP_PX);
      await highlight(page, page.locator("#host"), "tracked");
      await page.evaluate(() => document.getElementById("host")!.remove());
      await page.waitForTimeout(200);
      expect(await page.evaluate(() => getComputedStyle(document.getElementById("__rdk_highlight__")!).display)).toBe("none");
      await clearHighlight(page);
      expect(await page.locator("#__rdk_highlight__").count()).toBe(0);
    });
  });

  test.describe("terminal act", () => {
    test.skip(!ttydAvailable(), "ttyd is not installed");
    test.use({ rdk: { out: OUT, act: "act-term", storageState: join(OUT, "none.json") } });
    test("records a ttyd echo session", async ({ page, step }) => {
      const t = await startTerm({ command: ["bash", "-c", "echo hello; sleep 20"] });
      try {
        await page.goto(t.url);
        await expect(page.locator(".xterm-rows")).toContainText("hello", { timeout: 15000 });
        await step("term-hello");
        await hold(800);
        await step("term-end");
      } finally {
        t.stop();
      }
    });
  });

  test.describe("openTerminal", () => {
    test.skip(!ttydAvailable(), "ttyd is not installed");
    const slowRc = join(OUT, "slow.rc");
    test.beforeAll(() => {
      // A presenter rc that takes 2 s before the first prompt, like one that calls oc.
      writeFileSync(slowRc, "sleep 2\nPS1='demo$ '\nHISTFILE=/dev/null\n");
    });

    test.describe("act-strip", () => {
      test.use({ rdk: { out: OUT, act: "act-strip", storageState: join(OUT, "none.json") } });
      test("waits for the first prompt, run() returns after output, strip stays free", async ({ page, step }) => {
        await page.addInitScript(() => {
          const seen: string[] = [];
          (window as unknown as { __sizeOverlays: string[] }).__sizeOverlays = seen;
          new MutationObserver((muts) => {
            for (const m of muts) for (const n of Array.from(m.addedNodes)) {
              const t = (n.textContent || "").trim();
              if (/^\d+x\d+$/.test(t)) seen.push(t);
            }
          }).observe(document, { childList: true, subtree: true, characterData: true });
        });
        const t0 = Date.now();
        const term = await openTerminal(page, { rcFile: slowRc, firstPromptMs: 30000 });
        try {
          expect(Date.now() - t0).toBeGreaterThanOrEqual(2000);
          expect(term.session.promptCount()).toBeGreaterThanOrEqual(1);
          await step("strip-start");
          const before = term.session.promptCount();
          const t1 = Date.now();
          await term.run("sleep 1; echo done-marker", { readMs: 500 });
          expect(Date.now() - t1).toBeGreaterThanOrEqual(1000);
          expect(term.session.promptCount()).toBeGreaterThan(before);
          await expect(page.locator(".xterm-rows")).toContainText("done-marker");
          await term.run("seq 1 90", { readMs: 500 });
          await expect(page.locator(".xterm-rows")).toContainText("90");
          // The terminal must end above the caption strip.
          const box = await page.locator(".xterm-screen").boundingBox();
          expect(box).not.toBeNull();
          expect(box!.y + box!.height).toBeLessThanOrEqual(1080 - CAPTION_STRIP_PX + 1);
          expect(await page.evaluate(() => (window as unknown as { __sizeOverlays: string[] }).__sizeOverlays)).toEqual([]);
          await term.run("echo last-line", { readMs: 1500 });
          await hold(1500);
          await step("strip-end");
        } finally {
          term.stop();
        }
      });
    });

    test.describe("act-ff", () => {
      test.use({ rdk: { out: OUT, act: "act-ff", storageState: join(OUT, "none.json") } });
      test("fast-forward marks, run() times out, softHighlight and isRecording", async ({ page, step }) => {
        expect(isRecording()).toBe(process.env.DEMO_RECORD === "1");
        const term = await openTerminal(page, { rcFile: slowRc, firstPromptMs: 30000, reserveBottomPx: 0 });
        try {
          await step("ff-start");
          term.fastForward(4);
          await term.run("sleep 1.5; echo busy", { readMs: 100 });
          term.normalSpeed();
          fastForward(page);
          await hold(300);
          normalSpeed(page);
          await softHighlight(page, page.locator("#does-not-exist"), "x", 200);
          await expect(term.run("sleep 30", { timeoutMs: 2000 })).rejects.toThrow(/did not finish within 2000 ms: sleep 30/);
        } finally {
          term.stop();
        }
      });
    });

    test.describe("no-prompt", () => {
    test.use({ rdk: { out: OUT, act: "act-noprompt", storageState: join(OUT, "none.json") } });
    test("no first prompt throws", async ({ page }) => {
      const rc = join(OUT, "never.rc");
      writeFileSync(rc, "sleep 60\n");
      await expect(openTerminal(page, { rcFile: rc, firstPromptMs: 2500 })).rejects.toThrow(/no shell prompt within 2500 ms/);
    });
    });
  });

  test("rdk snap writes a PNG and a masked aria snapshot", async () => {
    const dir = join(OUT, "snap");
    // async spawn: the test's own http server must keep answering while rdk snap runs
    const code = await new Promise<number>((res) => {
      const c = spawn("node", [join(process.cwd(), "dist", "cli", "index.js"), "snap", base + "/", "--out", dir], { stdio: "ignore", env: { ...process.env, RDK_AUTH_STATE: join(OUT, "none.json") } });
      c.on("close", (n) => res(n ?? 1));
    });
    expect(code).toBe(0);
    const files = readdirSync(dir);
    expect(files.some((f) => f.endsWith(".png"))).toBe(true);
    const aria = files.find((f) => f.endsWith(".aria.yml"))!;
    const text = readFileSync(join(dir, aria), "utf8");
    expect(text).toContain("Recorder test");
    expect(text).toContain("<apps-domain>");
    expect(text).not.toContain("test-x");
  });

  test("login saves storageState without exposing the password", async () => {
    process.env[envName] = secretValue;
    const stateFile = join(OUT, "auth", "state.json");
    await login({ url: base + "/login", user: "demo-user", passwordEnv: envName, stateFile });
    expect(existsSync(stateFile)).toBe(true);
    expect(readFileSync(stateFile, "utf8")).not.toContain(secretValue);
    expect(readFileSync(stateFile, "utf8")).toContain("abc123");
    process.env[envName] = "wrong-" + secretValue;
    await expect(login({ url: base + "/login", user: "demo-user", passwordEnv: envName, stateFile: join(OUT, "auth", "x.json"), timeoutMs: 3000 })).rejects.toThrow(/login form/);
    delete process.env[envName];
  });

  test("outputs: webm 1920x1080, timeline, DOM snapshots", async () => {
    const acts = ["act-browser", ...(ttydAvailable() ? ["act-term"] : [])];
    for (const act of acts) {
      const webm = join(OUT, "raw", `${act}.webm`);
      expect(existsSync(webm)).toBe(true);
      expect(statSync(webm).size).toBeGreaterThan(1000);
      const pr = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", webm], { encoding: "utf8" });
      expect(pr.stdout.trim()).toBe("1920,1080");
    }
    const tl = JSON.parse(readFileSync(join(OUT, "timeline", "act-browser.json"), "utf8"));
    expect(tl.steps.map((s: any) => s.id)).toEqual(["one", "two"]);
    expect(tl.steps[1].t_start).toBeGreaterThan(tl.steps[0].t_start);
    for (const id of ["one", "two"]) expect(existsSync(join(OUT, "dom", `${id}.txt`))).toBe(true);
    const snap = readFileSync(join(OUT, "dom", "two.txt"), "utf8");
    expect(snap).toContain("<apps-domain>");
    expect(snap).not.toContain("test-x");
    if (ttydAvailable()) {
      const t2 = JSON.parse(readFileSync(join(OUT, "timeline", "act-term.json"), "utf8"));
      expect(t2.steps.length).toBe(2);
      expect(readFileSync(join(OUT, "dom", "term-hello.txt"), "utf8")).toContain("hello");
    }
    console.log(`RDK_TEST_OUT=${OUT}`);
  });
});

test.describe("rendered terminal frames", () => {
  test.skip(!ttydAvailable(), "ttyd is not installed");
  const frame = (webm: string, seekEnd: string, vf: string): { range: number; ymax: number } => {
    const r = spawnSync("ffmpeg", ["-v", "error", "-nostdin", "-sseof", seekEnd, "-i", webm, "-frames:v", "1", "-vf", `${vf},signalstats,metadata=print:file=-`, "-f", "null", "-"], { encoding: "utf8" });
    const get = (k: string) => Number((r.stdout.match(new RegExp(`lavfi.signalstats.${k}=(\\d+)`)) ?? [])[1]);
    return { range: get("YMAX") - get("YMIN"), ymax: get("YMAX") };
  };
  test("the caption strip of the last frame has no terminal text; the area above has", async () => {
    const webm = join(OUT, "raw", "act-strip.webm");
    const strip = frame(webm, "-1", `crop=1920:${CAPTION_STRIP_PX}:0:${1080 - CAPTION_STRIP_PX}`);
    const above = frame(webm, "-1", `crop=1920:120:0:${1080 - CAPTION_STRIP_PX - 130}`);
    expect(Number.isFinite(strip.range) && Number.isFinite(above.range)).toBe(true);
    expect(above.range, "control: glyphs are visible just above the strip").toBeGreaterThan(60);
    expect(strip.range, "bottom strip is uniform background").toBeLessThanOrEqual(10);
    expect(strip.ymax, "strip is painted with the dark terminal background").toBeLessThan(100);
  });
  test("timeline has the fast-forward segments", async () => {
    const tl = JSON.parse(readFileSync(join(OUT, "timeline", "act-ff.json"), "utf8"));
    expect(tl.ff.length).toBe(1 + 1);
    expect(tl.ff[0].factor).toBe(4);
    expect(tl.ff[1].factor).toBe(8);
    for (const seg of tl.ff) expect(seg.t_end).toBeGreaterThan(seg.t_start);
    expect(tl.ff[1].t_start).toBeGreaterThanOrEqual(tl.ff[0].t_end);
  });
});
