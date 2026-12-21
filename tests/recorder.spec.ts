import { createServer, type Server } from "node:http";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect, hold, typeHuman, highlight, clearHighlight, login, startTerm, ttydAvailable } from "../src/recorder/index.js";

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
