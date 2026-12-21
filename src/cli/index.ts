#!/usr/bin/env node
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { validateManifestFile } from "./validate.js";
import { redactCmd } from "./redact.js";
import { renderCmd } from "./render.js";
import { loginCmd } from "./login.js";
import { termCmd } from "./term.js";
import { runsheetCmd, actsCmd } from "./runsheet.js";
import { snapCmd } from "./snap.js";
import { recordCmd } from "./record.js";

const USAGE = `rdk - RHOAI demo kit

Usage:
  rdk validate [demo.yaml|dir] [--no-fs] [--name NAME] [--tag vX.Y.Z]
  rdk redact   <paths...> | --tracked | --staged
  rdk render   --help
  rdk login [--headed]   log in (env RDK_LOGIN_URL, RDK_LOGIN_USER, RDK_LOGIN_PASSWORD_ENV) and save recording/.auth/state.json
  rdk term [--rc FILE]   start ttyd on 127.0.0.1 for manual inspection
  rdk runsheet [--storyboard FILE]   Markdown table: act, step, kind, caption, proof point, expect, fallback
  rdk snap <url...> [--out DIR]      PNG + aria snapshot per URL (uses the rdk login session), to pick selectors
  rdk record [options]   login, reset, record every act, render, redact (rdk record --help)
`;

function validateCmd(args: string[]): number {
  let target = "demo.yaml";
  const opts: { noFs?: boolean; expectName?: string; tag?: string } = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--no-fs") opts.noFs = true;
    else if (a === "--name") opts.expectName = args[++i];
    else if (a === "--tag") opts.tag = args[++i];
    else if (a.startsWith("-")) {
      console.error(`rdk validate: unknown option ${a}`);
      return 2;
    } else target = a;
  }
  if (existsSync(target) && statSync(target).isDirectory()) target = join(target, "demo.yaml");
  // On a tag build in CI, enforce tag == v<version>.
  if (opts.tag === undefined && process.env.GITHUB_REF_TYPE === "tag" && process.env.GITHUB_REF_NAME) {
    opts.tag = process.env.GITHUB_REF_NAME;
  }
  const res = validateManifestFile(target, opts);
  for (const e of res.errors) console.error(e);
  if (res.ok) console.log(`ok: ${target}`);
  return res.ok ? 0 : 1;
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case "validate":
      return validateCmd(rest);
    case "redact":
      return redactCmd(rest);
    case "render":
      return renderCmd(rest);
    case "login":
      return loginCmd(rest);
    case "term":
      return termCmd(rest);
    case "runsheet":
      return runsheetCmd(rest);
    case "acts":
      return actsCmd(rest);
    case "snap":
      return snapCmd(rest);
    case "record":
      return recordCmd(rest);
    case undefined:
    case "-h":
    case "--help":
    case "help":
      console.log(USAGE);
      return 0;
    default:
      console.error(`rdk: unknown command '${cmd}'\n\n${USAGE}`);
      return 2;
  }
}

main(process.argv.slice(2)).then((rc) => process.exit(rc));
