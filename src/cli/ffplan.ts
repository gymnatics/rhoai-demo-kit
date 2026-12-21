import type { FastForwardSegment } from "../recorder/storyboard.js";

export const FF_OPEN_END = 999999;
const MIN_SEG = 0.1;

/** Sort and check that recorded segments do not overlap. Throws with a clear message. */
export function checkSegments(segs: FastForwardSegment[], label: string): FastForwardSegment[] {
  const out = segs.map((s) => ({ t_start: Number(s.t_start), t_end: Number(s.t_end), factor: Number(s.factor) }));
  for (const s of out) {
    if (![s.t_start, s.t_end, s.factor].every(Number.isFinite) || s.t_end <= s.t_start || !(s.factor > 1) || s.t_start < 0) {
      throw new Error(`${label}: invalid fast-forward segment ${JSON.stringify(s)}`);
    }
  }
  out.sort((a, b) => a.t_start - b.t_start);
  for (let i = 1; i < out.length; i++) {
    if (out[i].t_start < out[i - 1].t_end - 1e-6) throw new Error(`${label}: fast-forward segments overlap`);
  }
  return out;
}

/** Add `extra` segments to `base`, clipped to the gaps so `base` always wins. Both must be sorted and non-overlapping. */
export function mergeSegments(base: FastForwardSegment[], extra: FastForwardSegment[]): FastForwardSegment[] {
  const res = [...base];
  for (const e of extra) {
    let pieces: Array<[number, number]> = [[e.t_start, e.t_end]];
    for (const b of base) {
      const next: Array<[number, number]> = [];
      for (const [a, z] of pieces) {
        if (b.t_end <= a || b.t_start >= z) next.push([a, z]);
        else {
          if (b.t_start > a) next.push([a, b.t_start]);
          if (b.t_end < z) next.push([b.t_end, z]);
        }
      }
      pieces = next;
    }
    for (const [a, z] of pieces) if (z - a >= MIN_SEG) res.push({ t_start: a, t_end: z, factor: e.factor });
  }
  return res.sort((a, b) => a.t_start - b.t_start);
}
