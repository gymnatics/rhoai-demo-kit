import { existsSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { validateStoryboardFile } from "./validate.js";

const cell = (v: unknown) => String(v ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();

export function runsheetMarkdown(sb: any): string {
  const rows = ["| act | step | kind | caption | proof point | expect | fallback |", "|---|---|---|---|---|---|---|"];
  for (const act of sb.acts) {
    for (const s of act.steps) {
      rows.push(
        `| ${[act.id, s.id, s.kind ?? "proof", s.caption, s.proof_point, s.expect, s.fallback].map(cell).join(" | ")} |`,
      );
    }
  }
  return rows.join("\n") + "\n";
}

export function runsheetCmd(args: string[]): number {
  let file = "recording/storyboard.yaml";
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--storyboard") file = args[++i] ?? "";
    else if (a === "-h" || a === "--help") {
      console.log("rdk runsheet [--storyboard FILE]\nPrints a Markdown table of the storyboard: act, step, kind, caption, proof point, expect, fallback.");
      return 0;
    } else if (a.startsWith("-")) {
      console.error(`rdk runsheet: unknown option ${a}`);
      return 2;
    } else file = a;
  }
  if (!file || !existsSync(file)) {
    console.error(`rdk runsheet: storyboard ${file} not found`);
    return 2;
  }
  const errs = validateStoryboardFile(file);
  if (errs.length) {
    errs.forEach((e) => console.error(e));
    return 1;
  }
  process.stdout.write(runsheetMarkdown(parse(readFileSync(file, "utf8"))));
  return 0;
}

/** Hidden helper for bin/rdk-record.sh: one "id<TAB>spec" line per act. */
export function actsCmd(args: string[]): number {
  let file = "recording/storyboard.yaml";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--storyboard") file = args[++i] ?? "";
    else { console.error(`rdk acts: unknown option ${args[i]}`); return 2; }
  }
  const errs = existsSync(file) ? validateStoryboardFile(file) : [`rdk acts: storyboard ${file} not found`];
  if (errs.length) {
    errs.forEach((e) => console.error(e));
    return 1;
  }
  const sb: any = parse(readFileSync(file, "utf8"));
  for (const a of sb.acts) console.log(`${a.id}\t${a.spec ?? `recording/acts/${a.id}.spec.ts`}`);
  return 0;
}
