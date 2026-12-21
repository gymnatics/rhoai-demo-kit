import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parse } from "yaml";
import { validateStoryboardFile } from "../cli/validate.js";

export interface StoryboardStep {
  id: string;
  caption: string;
  min_hold?: number;
}
export interface StoryboardAct {
  id: string;
  source: "browser" | "terminal";
  spec?: string;
  steps: StoryboardStep[];
}
export interface Storyboard {
  schemaVersion: number;
  title: string;
  subtitle?: string;
  end_card?: { lines?: string[]; note?: string };
  acts: StoryboardAct[];
}

/** Load a storyboard and validate it with the kit schema plus the semantic checks. Throws on problems. */
export function loadStoryboard(file = "recording/storyboard.yaml"): Storyboard {
  const errors = validateStoryboardFile(file);
  if (errors.length) throw new Error(`storyboard ${file} is invalid:\n${errors.join("\n")}`);
  return parse(readFileSync(file, "utf8")) as Storyboard;
}

export interface TimelineEntry {
  id: string;
  t_start: number;
}

/** Collects step start times (seconds since the act video started) and writes the timeline JSON. */
export class TimelineLogger {
  readonly steps: TimelineEntry[] = [];
  private t0: number;

  constructor(readonly file: string, t0 = performance.now()) {
    this.t0 = t0;
  }

  /** Reset the clock origin (call right when the page, and so the video, is created). */
  reset(t0 = performance.now()): void {
    this.t0 = t0;
  }

  mark(id: string): number {
    const t = Math.round(((performance.now() - this.t0) / 1000) * 1000) / 1000;
    this.steps.push({ id, t_start: t });
    return t;
  }

  write(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify({ steps: this.steps }, null, 2) + "\n");
  }
}
