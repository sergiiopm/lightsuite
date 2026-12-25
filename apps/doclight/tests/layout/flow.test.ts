// @vitest-environment node
/** Lines worked out here and not by the browser: text at both sides of an object, columns of different width. */
import { describe, expect, it } from "vitest";
import { TextFlow, breakPlaces, outlineSpan, slotsAround, type Unit } from "@/layout/flow";
import { pageGeometry } from "@/layout/geometry";
import { createParts } from "@/editor/core/styles/defaults";
import { browserSuite } from "./suite";

const { page, drift } = browserSuite();

/** Words of the given widths with spaces of 5. */
const flowOf = (...widths: number[]) => {
  let left = 0;
  return new TextFlow(widths.map((width, index): Unit => {
    const unit = { from: index * 2, to: index * 2 + 1, next: index * 2 + 2, left, right: left + width, hard: false };
    left += width + 5;
    return unit;
  }), 0, 0);
};
const words = (flow: TextFlow, slots: (line: number) => ReturnType<typeof slotsAround>) =>
  flow.lines(slots)?.map(({ parts }) => parts.map(({ first, last }) => [first, last]));

describe("line breaker", () => {
  it("leaves out what is taken, and strips that are too narrow", () => {
    expect(slotsAround(100, [{ left: 40, right: 60 }], 24)).toEqual([{ left: 0, right: 40 }, { left: 60, right: 100 }]);
    expect(slotsAround(100, [{ left: 20, right: 60 }], 24)).toEqual([{ left: 60, right: 100 }]);
    expect(slotsAround(100, [], 24)).toEqual([{ left: 0, right: 100 }]);
  });
  it("fills the slots of a line from left to right and skips the ones where no word fits", () => {
    const sides = () => slotsAround(100, [{ left: 40, right: 60 }], 10);
    expect(words(flowOf(15, 15, 15, 15, 15), sides)).toEqual([[[0, 1], [2, 3]], [[4, 4]]]);
    expect(words(flowOf(15, 40, 15), (line) => (line ? sides() : slotsAround(100, [{ left: 30, right: 55 }], 10)))).toEqual([[[0, 0], [1, 1]], [[2, 2]]]);
    expect(words(flowOf(200), sides)).toBeUndefined();
  });
  it("goes on from lines already placed", () => {
    const flow = flowOf(20, 20, 20, 20, 20);
    const wide = flow.lines(() => slotsAround(50, [], 0))!;
    expect(flow.lines(() => slotsAround(25, [], 0), wide.slice(0, 1))!.map(({ start }) => start)).toEqual([0, 4, 6, 8]);
  });
  it("follows an outline", () => {
    const diamond = [[50, 0], [100, 50], [50, 100], [0, 50]] as const;
    expect(outlineSpan(diamond, 0, 25)).toEqual({ left: 25, right: 75 });
    expect(outlineSpan(diamond, 40, 60)).toEqual({ left: 0, right: 100 });
    expect(outlineSpan(diamond, 120, 140)).toBeNull();
  });
  it("finds where a line can break", () => {
    expect(breakPlaces("one two-three")).toEqual([4, 8, 13]);
  });
  it("places columns of different width", () => {
    const base = createParts().sections.final;
    const { columns } = pageGeometry({ ...base, columns: { count: 2, space: 720, separator: false, widths: [{ width: 3000, space: 600 }, { width: 4500, space: 0 }] } });
    expect(columns).toMatchObject({ width: 300, unequal: true, at: [{ x: 0, width: 200 }, { x: 240, width: 300 }] });
    expect(pageGeometry(base).columns.unequal).toBe(false);
  });
});

/** Text beside an object 100 px wide, 150 px from the left; the lines as [left, right, text]. */
const beside = (align: string, extra: Record<string, unknown> = {}) => page().evaluate(async ({ align, extra }) => {
  const { content } = harness;
  const image = { type: "image", attrs: { mediaId: "x", width: 952500, height: 952500, anchor: {
    hRel: "column", vRel: "paragraph", hOffset: 1428750, vOffset: 0, wrap: "square", behind: false, dist: { t: 0, b: 0, l: 95250, r: 95250 },
  }, ...extra } };
  await harness.open(content.doc(content.p([image, content.text("some words to fill the lines ".repeat(30).trim())], { align: align as "left" }), ...content.lines(4, "After")), content.plainParts());
  harness.layout.flush();
  return harness.flowLines();
}, { align, extra });

describe("text at both sides of an object", () => {
  it.each(["left", "justify", "center", "right"])("fills both sides, aligned %s", async (align) => {
    const lines = await beside(align);
    const first = lines.filter(({ top }) => Math.abs(top - lines[0].top) < 2);
    expect(first).toHaveLength(2);
    const [a, b] = first;
    expect(a.right).toBeLessThanOrEqual(140.5);
    expect(b.left).toBeGreaterThanOrEqual(259.5);
    if (align === "left" || align === "justify") expect([a.left, b.left]).toEqual([expect.closeTo(0, 0), expect.closeTo(260, 0)]);
    if (align === "justify" || align === "right") expect(a.right).toBeCloseTo(140, 0);
    if (align === "center") expect((a.left + a.right) / 2).toBeCloseTo(70, 0);
    // Below the object, whole lines again.
    const tops = [...new Set(lines.map(({ top }) => Math.round(top)))];
    expect(lines.filter(({ top }) => Math.round(top) === tops[7])).toHaveLength(1);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("honours an object with text at one side", async () => {
    const raw = '<wp:wrapSquare wrapText="left"/>';
    const lines = await beside("left", { raw });
    expect(Math.max(...lines.slice(0, 4).map(({ right }) => right))).toBeLessThanOrEqual(140.5);
    expect(new Set(lines.slice(0, 4).map(({ top }) => Math.round(top))).size).toBe(4);
  });

  it("keeps up with typing, undo and the object going away, and stays out of the document", async () => {
    await beside("left");
    const found = await page().evaluate(() => {
      const { view, layout } = harness;
      const before = JSON.stringify(view.state.doc.toJSON());
      view.dispatch(view.state.tr.insertText("inserted words here ", 2));
      layout.flush();
      const typed = harness.flowLines();
      const clean = !JSON.stringify(view.state.doc.toJSON()).includes("dl-") && before !== JSON.stringify(view.state.doc.toJSON());
      view.dispatch(view.state.tr.delete(1, 2));
      layout.flush();
      return { typed, clean, left: document.querySelectorAll(".dl-fill,.dl-lead,.dl-spread").length };
    });
    expect(found.typed[0].text.startsWith("inserted words")).toBe(true);
    expect(found.typed[1].left).toBeCloseTo(260, 0);
    expect(found.clean).toBe(true);
    expect(found.left).toBe(0);
    expect(await drift()).toBeLessThan(0.2);
  });
});

describe("objects at the end of a page", () => {
  it.each([[0, "one side"], [1428750, "both sides"]])("settles wherever the page ends, %i from the left, text at %s", async (hOffset) => {
    const found = await page().evaluate(async (hOffset) => {
      const { content } = harness;
      const wrong: string[] = [];
      for (let before = 38; before < 52; before += 1) {
        const image = { type: "image", attrs: { mediaId: "x", width: 952500, height: 952500, anchor: {
          hRel: "column", vRel: "paragraph", hOffset, vOffset: 0, wrap: "square", behind: false, dist: { t: 0, b: 0, l: 95250, r: 95250 },
        } } };
        await harness.open(content.doc(...content.lines(before), content.p([image, content.text("some words to fill the lines ".repeat(28).trim())]), ...content.lines(60, "After")), content.plainParts());
        const { layout } = harness;
        layout.flush();
        const drift = layout.audit().worst;
        const first = JSON.stringify(layout.signature());
        layout.invalidate();
        layout.flush();
        if (drift > 0.4 || first !== JSON.stringify(layout.signature())) wrong.push(`${before}: ${drift}`);
      }
      return wrong;
    }, hOffset);
    expect(found).toEqual([]);
  });
});

describe("columns of different width", () => {
  const open = (align: string, sentences = 260) => page().evaluate(async ({ align, sentences }) => {
    const { content } = harness;
    const parts = content.plainParts();
    parts.sections.final.columns = { count: 2, space: 600, separator: true, widths: [{ width: 5000, space: 600 }, { width: 2904, space: 0 }] };
    const text = "some words to fill the lines ".repeat(9).trim();
    await harness.open(content.doc(...Array.from({ length: Math.round(sentences / 9) }, () => content.p(text, { align: align as "left" }))), parts);
    harness.layout.flush();
    return harness.flowLines();
  }, { align, sentences });

  it.each(["left", "justify"])("holds the lines to their column, aligned %s", async (align) => {
    const lines = await open(align);
    const [wide, narrow] = [5000 / 15, 2904 / 15];
    const start = wide + 40;
    const second = lines.filter(({ left }) => left > start - 1);
    const first = lines.filter(({ left }) => left < 1);
    expect(first.length + second.length).toBe(lines.length);
    expect(first.length).toBeGreaterThan(20);
    expect(second.length).toBeGreaterThan(20);
    expect(Math.max(...first.map(({ right }) => right))).toBeLessThanOrEqual(wide + 0.5);
    expect(Math.max(...second.map(({ right }) => right))).toBeLessThanOrEqual(start + narrow + 0.5);
    // Nothing shorter than it had to be: the next word did not fit.
    expect(Math.min(...second.filter(({ text }) => text.length > 24).map(({ right }) => right))).toBeGreaterThan(start + narrow - 60);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("lays out the same after an edit as from the start", async () => {
    await open("left");
    const same = await page().evaluate(async () => {
      const { view, layout } = harness;
      view.dispatch(view.state.tr.insertText("a few more words that make the paragraph longer ", 5));
      layout.flush();
      const edited = JSON.stringify(layout.signature());
      layout.invalidate();
      layout.flush();
      return edited === JSON.stringify(layout.signature());
    });
    expect(same).toBe(true);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("moves the caret through the end of a column", async () => {
    await open("left");
    const found = await page().evaluate(() => {
      const { view, layout } = harness;
      const box = layout["pages"][0].breaks.map((brk) => ({ brk, start: brk.box.kind === "text" && brk.line !== undefined ? brk.box.pos + 1 + brk.box.lineStart(brk.line) : 0 })).find(({ start }) => start)!;
      const a = view.coordsAtPos(box.start - 3, 1);
      const b = view.coordsAtPos(box.start, 1);
      return { right: b.left - a.left, up: b.top - a.top };
    });
    expect(found.right).toBeGreaterThan(40);
    expect(found.up).toBeLessThan(-600);
  });
});
