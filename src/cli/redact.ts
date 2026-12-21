import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function redactCmd(args: string[]): number {
  const r = spawnSync("bash", [join(root, "bin", "rdk-redact.sh"), ...args], { stdio: "inherit" });
  return r.status ?? 2;
}
