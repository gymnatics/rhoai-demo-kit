import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parse } from "yaml";
import { validateStoryboardFile } from "../cli/validate.js";

export interface StoryboardStep {
  id: string;
  caption: string;
  min_hold?: number;
  /** Short id of the claim this step proves (for example P1). Shown in `rdk runsheet`. */
  proof_point?: string;
  /** What the viewer should see (observable pass criterion). */
  expect?: string;
  /** What to do when the live take differs from `expect`. */
  fallback?: string;
  /** proof (default): the caption states what the step proves. explain: context for on-screen noise. */
  kind?: "proof" | "explain";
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
/** A span of the act video (seconds since the video started) that `rdk render` plays `factor` times faster. */
export interface FastForwardSegment {
  t_start: number;
  t_end: number;
  factor: number;
}

/** Collects step start times (seconds since the act video started) and writes the timeline JSON. */
export class TimelineLogger {
  readonly steps: TimelineEntry[] = [];
  readonly ff: FastForwardSegment[] = [];
  private open?: { t_start: number; factor: number };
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

  private now(): number {
    return Math.round(((performance.now() - this.t0) / 1000) * 1000) / 1000;
  }

  /** Start a fast-forward segment (a running one with another factor is closed first). */
  ffStart(factor = 8): void {
    if (!(factor > 1)) throw new Error(`fastForward: factor must be greater than 1 (got ${factor})`);
    if (this.open && this.open.factor === factor) return;
    this.ffEnd();
    this.open = { t_start: this.now(), factor };
  }

  /** End the running fast-forward segment (no-op when none is running). Segments under 0.1 s are dropped. */
  ffEnd(): void {
    if (!this.open) return;
    const t_end = this.now();
    if (t_end - this.open.t_start >= 0.1) this.ff.push({ t_start: this.open.t_start, t_end, factor: this.open.factor });
    this.open = undefined;
  }

  write(): void {
    this.ffEnd();
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify({ steps: this.steps, ff: this.ff }, null, 2) + "\n");
  }
}
