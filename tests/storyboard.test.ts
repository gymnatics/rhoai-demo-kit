import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertOutputDirSafe } from "../src/recorder/guard.js";

const root = resolve(import.meta.dirname, "..", "..");
const cli = join(root, "dist", "cli", "index.js");
const dir = mkdtempSync(join(tmpdir(), "rdk-sb-"));

function sb(step: string, act = ""): string {
  const f = join(dir, `sb-${Math.random().toString(36).slice(2)}.yaml`);
  writeFileSync(f, `schemaVersion: 1\ntitle: T\nacts:\n  - id: a1\n    source: terminal\n${act}    steps:\n      - {id: s1, caption: "Hello", ${step}}\n`);
  return f;
}
const rdk = (...a: string[]) => spawnSync("node", [cli, ...a], { encoding: "utf8" });

test("runsheet prints a Markdown table with the new fields", () => {
  const f = sb('proof_point: P1, expect: "prompt shown | ok", fallback: "rerun", kind: explain');
  const r = rdk("runsheet", "--storyboard", f);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.equal(lines[0], "| act | step | kind | caption | proof point | expect | fallback |");
  assert.equal(lines[2], "| a1 | s1 | explain | Hello | P1 | prompt shown \\| ok | rerun |");
});

test("kind defaults to proof in the runsheet", () => {
  const r = rdk("runsheet", sb("min_hold: 1"));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\| a1 \| s1 \| proof \| Hello \|/);
});

test("schema rejects bad proof_point, kind, long expect, bad fast_forward, unknown keys", () => {
  for (const bad of ['proof_point: "has space"', 'proof_point: "12345678901234567"', "kind: other", `expect: "${"x".repeat(201)}"`, `fallback: "${"x".repeat(201)}"`, "fast_forward: 1", "fast_forward: 100", "bogus: 1"]) {
    const r = rdk("runsheet", sb(bad));
    assert.equal(r.status, 1, `${bad} should be rejected`);
  }
  assert.equal(rdk("runsheet", sb("fast_forward: 8", "    fast_forward: 4\n")).status, 0);
});

test("outputDir guard", () => {
  assert.throws(() => assertOutputDirSafe("recording/out/raw", "recording/out/raw"), /raw video directory/);
  assert.throws(() => assertOutputDirSafe("recording/out/raw/x", "recording/out/raw"), /raw video directory/);
  assert.throws(() => assertOutputDirSafe("recording/out", "recording/out/raw"), /raw video directory/);
  assertOutputDirSafe("recording/out/pw-results", "recording/out/raw");
  assertOutputDirSafe("test-results", "recording/out/raw");
});
