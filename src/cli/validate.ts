import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { ErrorObject } from "ajv";
import { parse } from "yaml";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

function loadSchema(name: string): object {
  return JSON.parse(readFileSync(join(root, "schema", name), "utf8"));
}

function ajvErrors(errs: ErrorObject[] | null | undefined): string[] {
  return (errs ?? []).map((e) => {
    const field = e.instancePath ? e.instancePath.replace(/^\//, "").replace(/\//g, ".") : "(root)";
    const extra = e.keyword === "additionalProperties" ? ` '${e.params.additionalProperty}'` : "";
    return `${field}: ${e.message}${extra}`;
  });
}

// Same rules as the toolkit's _ext_demo_path_ok (minus the file check).
export function relPathOk(rel: string): boolean {
  if (!rel) return false;
  if (rel.startsWith("/")) return false;
  return !rel.split("/").includes("..");
}

export interface ValidateOptions {
  /** Skip checks that need the demo repo checkout (entrypoint files, storyboard, git). */
  noFs?: boolean;
  /** Registry name the manifest name must equal (toolkit "namemis" check). */
  expectName?: string;
  /** Tag name being built; must equal "v"+version. */
  tag?: string;
}

export interface ValidateResult {
  ok: boolean;
  errors: string[];
}

export function validateManifestFile(file: string, opts: ValidateOptions = {}): ValidateResult {
  const errors: string[] = [];
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return { ok: false, errors: [`${file}: cannot read file`] };
  }
  let doc: any;
  try {
    doc = parse(text);
  } catch {
    return { ok: false, errors: ["demo.yaml: not valid YAML"] };
  }
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile<any>(loadSchema("demo.schema.json"));
  if (!validate(doc)) {
    for (const m of ajvErrors(validate.errors)) errors.push(`demo.yaml: ${m}`);
    return { ok: false, errors };
  }

  if (opts.expectName !== undefined && doc.name !== opts.expectName) {
    errors.push(`demo.yaml: name '${doc.name}' does not match expected name '${opts.expectName}'`);
  }
  if (opts.tag !== undefined && opts.tag !== `v${doc.version}`) {
    errors.push(`demo.yaml: version '${doc.version}' does not match tag '${opts.tag}' (expected v${doc.version})`);
  }

  if (!opts.noFs) {
    const dir = dirname(resolve(file));
    for (const [ep, argv] of Object.entries<string[]>(doc.entrypoints)) {
      if (!existsSync(join(dir, argv[0]))) {
        errors.push(`demo.yaml: entrypoints.${ep}[0] '${argv[0]}' does not exist`);
      }
    }
    const sb = doc.recording?.storyboard as string | undefined;
    if (sb) {
      const sbPath = join(dir, sb);
      if (!existsSync(sbPath)) {
        errors.push(`demo.yaml: recording.storyboard '${sb}' does not exist`);
      } else {
        errors.push(...validateStoryboardFile(sbPath, dir));
      }
    }
    errors.push(...untrackedPrivateDocs(dir));
  }
  return { ok: errors.length === 0, errors };
}

export function validateStoryboardFile(file: string, demoDir?: string): string[] {
  const errors: string[] = [];
  let doc: any;
  try {
    doc = parse(readFileSync(file, "utf8"));
  } catch {
    return [`storyboard: ${file} is not valid YAML`];
  }
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile<any>(loadSchema("storyboard.schema.json"));
  if (!validate(doc)) {
    return ajvErrors(validate.errors).map((m) => `storyboard: ${m}`);
  }
  const actIds = new Set<string>();
  const stepIds = new Set<string>();
  for (const act of doc.acts) {
    if (actIds.has(act.id)) errors.push(`storyboard: acts.id '${act.id}' is not unique`);
    actIds.add(act.id);
    if (act.spec && demoDir && !existsSync(join(demoDir, act.spec))) {
      errors.push(`storyboard: acts.spec '${act.spec}' does not exist`);
    }
    for (const step of act.steps) {
      if (stepIds.has(step.id)) errors.push(`storyboard: steps.id '${step.id}' is not unique`);
      stepIds.add(step.id);
      if (String(step.caption).split("\n").length > 2) {
        errors.push(`storyboard: steps.caption '${step.id}' has more than 2 lines`);
      }
    }
  }
  return errors;
}

// PRD.md / Decisions.md must never be tracked (they are local planning docs).
function untrackedPrivateDocs(dir: string): string[] {
  try {
    const out = execFileSync(
      "git",
      ["-C", dir, "ls-files", "PRD.md", "Decisions.md", "prd.md", "decisions.md"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    return out
      .split("\n")
      .filter(Boolean)
      .map((f) => `repo: ${f} must not be tracked by git`);
  } catch {
    return []; // not a git checkout
  }
}
