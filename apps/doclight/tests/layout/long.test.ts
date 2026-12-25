// @vitest-environment node
/** One paragraph of hundreds of pages: the work goes in slices and the pages are the same. */
import { describe, expect, it } from "vitest";
import { browserSuite } from "./suite";

const { page, drift } = browserSuite();
const LETTERS = 400_000;

/** Opens it without waiting for the pages. */
const open = (unit: string) => page().evaluate(async ([unit, letters]) => {
  const { content } = harness;
  const text = unit.repeat(Math.ceil(letters / unit.length)).slice(0, letters);
  await harness.open(content.doc(content.p("Before"), content.p(text), content.p("After")), content.plainParts(), {}, false);
}, [unit, LETTERS] as const);

describe("a paragraph of 400,000 letters", () => {
  it.each(["some words of a long text ", "a"])("gives the window a turn while its pages are found, %j", async (unit) => {
    await open(unit);
    const found = await page().evaluate(async () => {
      const { layout, view } = harness;
      // Slow reads, as those of a paragraph several times as long, or on a slow computer.
      const read = view.coordsAtPos.bind(view);
      let looks = 0;
      view.coordsAtPos = (pos, side) => {
        looks += 1;
        for (const end = performance.now() + 0.5; performance.now() < end;);
        return read(pos, side);
      };
      layout.invalidate();
      let turns = 0;
      while (!layout.complete && turns < 1000) {
        await new Promise((resolve) => setTimeout(resolve));
        turns += 1;
      }
      const opening = looks / layout.info.pageCount;
      looks = 0;
      view.dispatch(view.state.tr.insertText("x", 5000));
      await layout.whenComplete();
      const typing = looks / layout.info.pageCount;
      delete (view as { coordsAtPos?: unknown }).coordsAtPos;
      const quick = [JSON.stringify(layout.signature()), harness.starts().join()];
      layout.invalidate();
      layout.flush();
      return { turns, opening, typing, pages: layout.info.pageCount, same: quick[0] === JSON.stringify(layout.signature()) && quick[1] === harness.starts().join() };
    });
    expect(found.pages).toBeGreaterThan(70);
    expect(found.same).toBe(true);
    expect(found.turns).toBeGreaterThan(5);
    // Bisection alone takes twenty for each page.
    expect(found.opening).toBeLessThan(14);
    // After an edit the places are nearly known, more so when the words end the lines where they did.
    expect(found.typing).toBeLessThan(unit === "a" ? 12 : 6);
    expect(await drift()).toBeLessThan(0.4);
  });

  it("takes edits between slices, anywhere, and ends in the pages of a new layout", async () => {
    await open("some words of a long text ");
    const wrong = await page().evaluate(async () => {
      const { layout, view, content } = harness;
      const rnd = content.random(5);
      const wrong: string[] = [];
      const size = () => view.state.doc.child(1).content.size;
      for (let step = 0; step < 10; step += 1) {
        // Two in a row: the second one finds the pages of the first half done.
        for (let twice = 0; twice < 2; twice += 1) {
          const at = 9 + Math.floor(rnd() * (size() - 3000));
          const kind = rnd();
          if (kind < 0.4) view.dispatch(view.state.tr.insertText("more words to insert ".repeat(1 + Math.floor(rnd() * 30)), at));
          else if (kind < 0.7) view.dispatch(view.state.tr.delete(at, at + 1 + Math.floor(rnd() * 2500)));
          else if (kind < 0.85) harness.undo();
          else view.dispatch(view.state.tr.insertText("New line above ".repeat(20), 1));
          await new Promise((resolve) => setTimeout(resolve));
        }
        await layout.whenComplete();
        const drift = layout.audit().worst;
        const quick = JSON.stringify(layout.signature()) + harness.starts().join();
        layout.invalidate();
        layout.flush();
        if (drift > 0.4 || quick !== JSON.stringify(layout.signature()) + harness.starts().join()) wrong.push(`${step}: ${drift}`);
      }
      return wrong;
    });
    expect(wrong).toEqual([]);
  }, 60_000);
});
