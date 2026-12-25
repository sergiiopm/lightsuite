import { describe, expect, it } from "vitest";
import { begin, ended, following, goTo, left, press, step, type Run } from "~/present/run";

const five = (from: number | null = null, ...hidden: number[]) => begin([11, 12, 13, 14, 15], new Set(hidden), from);
const keys = (run: Run, ...list: string[]) => list.reduce((now, key) => press(now, { key }) as Run, run);
const on = (run: Run) => (ended(run) ? "end" : run.order[run.at]);

describe("a presentation", () => {
  it("goes there and back, and leaves after the end", () => {
    let run = five();
    expect(on(run)).toBe(11);
    run = keys(run, "ArrowRight", "PageDown", " ", "Enter");
    expect(on(run)).toBe(15);
    expect(following(run)).toBeNull();
    run = keys(run, "n");
    expect(on(run)).toBe("end");
    expect(press(run, { key: "ArrowRight" })).toBe("leave");
    expect(on(keys(run, "PageUp"))).toBe(15);
    expect(on(keys(five(), "ArrowLeft"))).toBe(11);
  });
  it("a key held down does not leave", () => {
    const run = keys(five(15), "ArrowRight");
    expect(press(run, { key: "ArrowRight", repeat: true })).toBe(run);
  });
  it("passes over the hidden ones, which can be asked for", () => {
    const run = five(null, 11, 13, 15);
    expect(on(run)).toBe(12);
    expect(on(keys(run, "ArrowRight"))).toBe(14);
    expect(on(keys(run, "ArrowRight", "ArrowRight"))).toBe("end");
    expect(on(keys(run, "End"))).toBe(14);
    expect(on(keys(run, "ArrowLeft"))).toBe(12);
    expect(on(keys(run, "3", "Enter"))).toBe(13);
    expect(on(five(13, 13))).toBe(13);
    expect(on(goTo(run, 15))).toBe(15);
  });
  it("goes to a slide by its number, and forgets one that is not there", () => {
    const many = begin(Array.from({ length: 120 }, (_, index) => index + 1), new Set(), null);
    expect(on(keys(many, "1", "0", "7", "Enter"))).toBe(107);
    const none = keys(many, "4", "0", "0", "Enter");
    expect([on(none), none.typed]).toEqual([1, ""]);
    expect(keys(many, "0", "1", "2", "Backspace").typed).toBe("1");
    expect(on(keys(many, "5", "ArrowRight"))).toBe(2);
    expect(press(keys(many, "5"), { key: "Escape" })).toBe("leave");
  });
  it("a blank screen comes back to the same slide", () => {
    const black = keys(five(12), "b");
    expect(black.blank).toBe("black");
    expect(keys(black, "B").blank).toBeNull();
    expect(keys(black, "w").blank).toBe("white");
    expect(keys(five(12), ".").blank).toBe("black");
    const back = step(black, 1)!;
    expect([on(back), back.blank]).toEqual([12, null]);
  });
  it("leaves alone what is not of it", () => {
    expect(press(five(), { key: "ArrowRight", ctrlKey: true })).toBeNull();
    expect(press(five(), { key: "x" })).toBeNull();
    expect(press(five(), { key: "v" })).toBe("view");
    const run = five(13);
    expect(press(run, { key: "F5" })).toBe(run);
  });
});

describe("the clicks of a slide", () => {
  const run = begin([11, 12, 13], new Set(), null, new Map([[11, 2], [12, 1]]));
  const where = ({ at, done, fresh }: Run) => [at, done, fresh];
  it("come before the next slide, and going back undoes them", () => {
    const list = [run];
    for (let i = 0; i < 6; i++) list.push(step(list.at(-1)!, 1)!);
    expect(list.map(({ at, done }) => [at, done])).toEqual([[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [2, 0], [3, 0]]);
    let back = list.at(-1)!;
    const seen = [];
    for (let i = 0; i < 6; i++) seen.push(where(back = step(back, -1)!).slice(0, 2));
    expect(seen).toEqual([[2, 0], [1, 1], [1, 0], [0, 2], [0, 1], [0, 0]]);
    expect(step(back, -1)!.at).toBe(0);
  });
  it("start again when one goes to a slide by its number, and nothing begins by itself when one comes back", () => {
    expect(where(keys(run, "ArrowRight", "ArrowRight", "ArrowRight", "ArrowLeft"))).toEqual([0, 2, false]);
    expect(where(keys(run, "ArrowRight", "2", "Enter"))).toEqual([1, 0, true]);
    expect(where(keys(run, "ArrowRight", "Home"))).toEqual([0, 0, true]);
    expect(left(run)).toBe(2);
    expect(left(keys(run, "End"))).toBe(0);
  });
});
