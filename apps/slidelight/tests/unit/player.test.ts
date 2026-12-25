import { expect, test } from "vitest";
import type { Act } from "~/app/model";
import { fates } from "~/present/player";

const act = (what: Act["what"], id: number, delay = 0): Act => ({ shapes: [{ id, nth: 0 }], what, look: "none", dir: "l", delay, ms: 0 });
const after = (steps: Act[][], done: number) => Object.fromEntries(fates(steps, done, ({ shapes }) => shapes.map(({ id }) => id)));

test("each thing is seen, waits or is gone after some clicks", () => {
  const steps = [[act("in", 1)], [act("in", 2), act("out", 1)], [act("out", 3)]];
  expect(after(steps, 0)).toEqual({ 1: "waits", 2: "waits", 3: "seen" });
  expect(after(steps, 1)).toEqual({ 1: "seen", 2: "waits", 3: "seen" });
  expect(after(steps, 2)).toEqual({ 1: "gone", 2: "seen", 3: "seen" });
  expect(after(steps, 3)).toEqual({ 1: "gone", 2: "seen", 3: "gone" });
});
test("in the same click the last one in time wins, and playing hides nothing", () => {
  expect(after([[act("out", 1, 500), act("in", 1)]], 1)).toEqual({ 1: "gone" });
  expect(after([[act("play", 1)]], 1)).toEqual({});
});
