import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSegments, mergeSegments } from "../src/cli/ffplan.js";

test("merge: recorded segments win, declared ones fill the gaps", () => {
  const base = [{ t_start: 10, t_end: 20, factor: 8 }];
  const extra = [{ t_start: 0, t_end: 30, factor: 4 }];
  assert.deepEqual(mergeSegments(base, extra), [
    { t_start: 0, t_end: 10, factor: 4 },
    { t_start: 10, t_end: 20, factor: 8 },
    { t_start: 20, t_end: 30, factor: 4 },
  ]);
});

test("check: overlap and bad factors are rejected", () => {
  assert.throws(() => checkSegments([{ t_start: 0, t_end: 5, factor: 8 }, { t_start: 4, t_end: 6, factor: 8 }], "x"), /overlap/);
  assert.throws(() => checkSegments([{ t_start: 0, t_end: 5, factor: 1 }], "x"), /invalid/);
  assert.throws(() => checkSegments([{ t_start: 5, t_end: 5, factor: 2 }], "x"), /invalid/);
});
