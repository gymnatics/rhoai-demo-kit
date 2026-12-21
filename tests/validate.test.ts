import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..", "..");
const cli = join(root, "dist", "cli", "index.js");
const fx = join(root, "tests", "fixtures", "demo-yaml");

function rdk(...args: string[]) {
  const r = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
  return { rc: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
}

// Standalone fixture files are validated with --no-fs (no deploy.sh next to them).
for (const f of readdirSync(join(fx, "valid"))) {
  test(`valid/${f} passes`, () => {
    const r = rdk("validate", join(fx, "valid", f), "--no-fs");
    assert.equal(r.rc, 0, r.out);
  });
}

// [fixture, extra args, substring the error must contain (names the field)]
const invalid: Array<[string, string[], string]> = [
  ["floatmin", ["--no-fs"], "rhoai.min"],
  ["trav1", ["--no-fs"], "entrypoints.deploy.0"],
  ["trav2", ["--no-fs"], "entrypoints.deploy.0"],
  ["badsemver", ["--no-fs"], "version"],
  ["badtier", ["--no-fs"], "features.0.tier"],
  ["unknownkey", ["--no-fs"], "bogus"],
  ["badsyntax", ["--no-fs"], "not valid YAML"],
  ["namemis", ["--no-fs", "--name", "namemis"], "name"],
  // fs mode: no missing.sh next to the fixture
  ["noentry", [], "entrypoints.deploy[0] 'missing.sh'"],
];
for (const [name, extra, needle] of invalid) {
  test(`invalid/${name} fails naming the field`, () => {
    const r = rdk("validate", join(fx, "invalid", `${name}.yaml`), ...extra);
    assert.equal(r.rc, 1, r.out);
    assert.ok(r.out.includes(needle), `expected '${needle}' in: ${r.out}`);
  });
}

test("fs mode passes when entrypoint files exist", () => {
  const d = mkdtempSync(join(tmpdir(), "rdk-"));
  copyFileSync(join(fx, "valid", "good.yaml"), join(d, "demo.yaml"));
  writeFileSync(join(d, "deploy.sh"), "#!/bin/bash\n");
  const r = rdk("validate", d);
  assert.equal(r.rc, 0, r.out);
});

test("fs mode rejects a tracked PRD.md", () => {
  const d = mkdtempSync(join(tmpdir(), "rdk-"));
  copyFileSync(join(fx, "valid", "good.yaml"), join(d, "demo.yaml"));
  writeFileSync(join(d, "deploy.sh"), "#!/bin/bash\n");
  writeFileSync(join(d, "PRD.md"), "x\n");
  const g = (...a: string[]) =>
    spawnSync("git", ["-C", d, "-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { encoding: "utf8" });
  g("init", "-q");
  g("add", "-A");
  g("commit", "-q", "-m", "x");
  const r = rdk("validate", d);
  assert.equal(r.rc, 1, r.out);
  assert.ok(r.out.includes("PRD.md"), r.out);
});

test("tag must equal v<version>", () => {
  const ok = rdk("validate", join(fx, "valid", "good.yaml"), "--no-fs", "--tag", "v0.1.0");
  assert.equal(ok.rc, 0, ok.out);
  const bad = rdk("validate", join(fx, "valid", "good.yaml"), "--no-fs", "--tag", "v0.2.0");
  assert.equal(bad.rc, 1, bad.out);
  assert.ok(bad.out.includes("tag"), bad.out);
});

test("storyboard ids must be unique", () => {
  const d = mkdtempSync(join(tmpdir(), "rdk-"));
  mkdirSync(join(d, "recording"));
  copyFileSync(join(fx, "valid", "openshell.yaml"), join(d, "demo.yaml"));
  writeFileSync(join(d, "deploy.sh"), "#!/bin/bash\n");
  writeFileSync(
    join(d, "recording", "storyboard.yaml"),
    [
      "schemaVersion: 1",
      "title: t",
      "acts:",
      "  - id: a1",
      "    source: terminal",
      "    steps:",
      "      - {id: s1, caption: one}",
      "      - {id: s1, caption: two}",
      "",
    ].join("\n"),
  );
  const r = rdk("validate", d);
  assert.equal(r.rc, 1, r.out);
  assert.ok(r.out.includes("steps.id 's1'"), r.out);
});
