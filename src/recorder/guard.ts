import { isAbsolute, relative, resolve, sep } from "node:path";

const inside = (parent: string, child: string): boolean => {
  const r = relative(parent, child);
  return r === "" || (r !== ".." && !r.startsWith(".." + sep) && !isAbsolute(r));
};

/**
 * Playwright wipes its outputDir at the start of every run. If that directory is, contains or sits inside
 * `<out>/raw`, the previous acts' videos are deleted. Throws a clear error in that case.
 */
export function assertOutputDirSafe(playwrightOutputDir: string, rawDir: string): void {
  const o = resolve(playwrightOutputDir);
  const r = resolve(rawDir);
  if (inside(r, o) || inside(o, r)) {
    throw new Error(
      `Playwright outputDir (${o}) is, contains or is inside the recorder's raw video directory (${r}). ` +
        "Playwright deletes its outputDir at the start of each run, which would remove recorded acts. " +
        "Set outputDir in playwright.config.ts to a sibling such as './recording/out/pw-results'.",
    );
  }
}
