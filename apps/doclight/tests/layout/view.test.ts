// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Section } from "@/model/document";
import { browserSuite } from "./suite";

const { page, drift, starts, frame, keys } = browserSuite();

describe("sections", () => {
  /** Portrait, landscape and small paper, each section on its own page. */
  const mixed = () => page().evaluate(async () => {
    const { content } = harness;
    const parts = content.plainParts();
    const base = parts.sections.final;
    parts.sections = {
      a: { ...base, id: "a" },
      b: { ...base, id: "b", page: { width: 16838, height: 11906, orientation: "landscape" } },
      final: { ...base, page: { width: 8391, height: 11906, orientation: "portrait" }, margins: { ...base.margins, gutter: 567 } },
    };
    const long = "words that fill the line ".repeat(12);
    await harness.open(content.doc(
      ...content.lines(60, "Portrait"), content.p(long, { sectionId: "a" }),
      ...content.lines(40, "Landscape"), content.p(long, { sectionId: "b" }),
      ...content.lines(50, "Small"), content.p(long),
    ), parts);
    const { layout, view } = harness;
    return Array.from({ length: layout.info.pageCount }, (_, index) => {
      const info = layout.pageInfo(index + 1)!;
      const element = view.nodeDOM(info.from) as HTMLElement;
      const rect = (element.nodeType === 1 ? element : element.parentElement!).getBoundingClientRect();
      const stage = view.dom.getBoundingClientRect();
      return {
        section: info.sectionId, width: Math.round(info.width), height: Math.round(info.height),
        // Where the text is inside its sheet.
        left: Math.round(rect.left - stage.left - info.left), right: Math.round(info.left + info.width + stage.left - rect.right),
      };
    });
  });

  it("gives each page the paper and margins of its section", async () => {
    const pages = await mixed();
    expect(pages.map(({ section }) => section)).toEqual(["a", "a", "b", "b", "final", "final"]);
    expect(pages[0]).toMatchObject({ width: 794, height: 1123, left: 113, right: 113 });
    expect(pages[2]).toMatchObject({ width: 1123, height: 794, left: 113, right: 113 });
    expect(pages[4]).toMatchObject({ width: 559, height: 794, left: 151, right: 113 });
    expect(await drift()).toBeLessThan(0.2);
  });

  it("keeps pages right when text moves from one paper to another", async () => {
    await mixed();
    const result = await page().evaluate(() => {
      const { layout, view } = harness;
      const at = harness.posOf("Portrait 10");
      view.dispatch(view.state.tr.insertText("more text here ".repeat(300), at));
      layout.flush();
      // Joins the first section with the second.
      const end = view.state.doc.resolve(harness.posOf("Landscape 1")).before();
      const mark = view.state.doc.resolve(end - 1).before();
      view.dispatch(view.state.tr.setNodeMarkup(mark, null, { ...view.state.doc.nodeAt(mark)!.attrs, sectionId: null }));
      layout.flush();
      const quick = layout.signature();
      const drift = layout.audit().worst;
      layout.invalidate();
      layout.flush();
      return { drift, equal: JSON.stringify(quick) === JSON.stringify(layout.signature()), section: layout.pageInfo(1)!.sectionId };
    });
    expect(result).toEqual({ drift: expect.closeTo(0, 0), equal: true, section: "b" });
  });

  it.each([["evenPage", 1, 2, false], ["oddPage", 1, 3, true], ["evenPage", 60, 4, true], ["oddPage", 60, 3, false]] as const)(
    "starts a %s section after %i lines on page %i", async (type, count, expected, blank) => {
      const result = await page().evaluate(async ({ type, count }) => {
        const { content } = harness;
        const parts = content.plainParts();
        const base = parts.sections.final;
        parts.sections = { a: { ...base, id: "a" }, final: { ...base, type } };
        await harness.open(content.doc(...content.lines(count), content.p("End", { sectionId: "a" }), content.p("Second section")), parts);
        const at = harness.layout.pageAt(harness.posOf("Second section"));
        return { at, blank: harness.layout.pageInfo(at - 1)!.blank, total: harness.layout.info.pageCount };
      }, { type: type as Section["type"], count });
      expect(result).toEqual({ at: expected, blank, total: expected });
      expect(await drift()).toBeLessThan(0.2);
    });

  it("restarts page numbers and formats them", async () => {
    const labels = await page().evaluate(async () => {
      const { content } = harness;
      const parts = content.plainParts();
      const base = parts.sections.final;
      parts.sections = {
        a: { ...base, id: "a", pageNumbers: { format: "lowerRoman" } }, final: { ...base, pageNumbers: { start: 5 } },
      };
      await harness.open(content.doc(...content.lines(70), content.p("", { sectionId: "a" }), ...content.lines(70)), parts);
      return Array.from({ length: harness.layout.info.pageCount }, (_, index) => harness.layout.pageInfo(index + 1)!.label);
    });
    expect(labels).toEqual(["i", "ii", "5", "6"]);
  });
});

describe("zoom", () => {
  it("never changes the breaks and keeps the place", async () => {
    const result = await page().evaluate(async () => {
      const { content } = harness;
      const { doc, parts } = content.report(12);
      await harness.open(doc, parts);
      const { layout } = harness;
      layout.scrollToPage(9);
      const signature = JSON.stringify(layout.signature());
      const found: { zoom: number; page: number; drift: number; same: boolean }[] = [];
      for (const zoom of [0.5, 0.75, 0.9, 1.1, 1.25, 1.5, 2, 3, 1]) {
        layout.setZoom(zoom);
        const { currentPage } = layout.info;
        // Measured again at this zoom, not only scaled.
        layout.invalidate();
        layout.flush();
        found.push({ zoom, page: currentPage, drift: layout.audit().worst, same: JSON.stringify(layout.signature()) === signature });
      }
      return found;
    });
    expect(result.filter(({ same }) => !same)).toEqual([]);
    expect(Math.max(...result.map(({ drift }) => drift))).toBeLessThan(0.3);
    for (const { page } of result) expect(Math.abs(page - 9)).toBeLessThanOrEqual(1);
  });

  it("types and clicks at another zoom", async () => {
    await page().evaluate(async () => {
      const { content } = harness;
      await harness.open(content.doc(...content.lines(120)), content.plainParts(), { zoom: 1.5 });
      harness.layout.scrollToPage(2);
    });
    await frame();
    const at = await page().evaluate(() => {
      const { left, top, bottom } = harness.view.coordsAtPos(harness.posOf("Line 60") + 4);
      return { x: left + 1, y: (top + bottom) / 2 };
    });
    await page().mouse.click(at.x, at.y);
    await page().keyboard.type("X");
    expect(await page().evaluate(() => harness.view.state.doc.textContent.includes("LineX 60"))).toBe(true);
    expect(await drift()).toBeLessThan(0.2);
  });
});

describe("web view", () => {
  it("shows one continuous column and comes back with the same pages", async () => {
    const before = await page().evaluate(async () => {
      const { content } = harness;
      const { doc, parts } = content.report(8);
      await harness.open(doc, parts);
      return harness.starts();
    });
    const web = await page().evaluate(async () => {
      const { layout, view } = harness;
      layout.setMode("web");
      await layout.whenComplete();
      const spacers = view.dom.querySelectorAll(".dl-brk,.dl-line-gap,.dl-cell-gap,.dl-cell-cut,.dl-shift,.dl-clip").length;
      const sheet = document.querySelector(".dl-pages")!;
      // Space between blocks: nothing larger than the styles give.
      let widest = 0;
      for (const block of view.dom.children) {
        const next = block.nextElementSibling;
        if (next) widest = Math.max(widest, next.getBoundingClientRect().top - block.getBoundingClientRect().bottom);
      }
      return { spacers, widest, shown: getComputedStyle(sheet).display, info: layout.info, wide: view.dom.getBoundingClientRect().width };
    });
    expect(web).toMatchObject({ spacers: 0, shown: "none", wide: 760, info: { mode: "web", pageCount: 1, currentPage: 1, complete: true } });
    expect(web.widest).toBeLessThan(40);
    await page().evaluate(() => harness.caret(5));
    await page().keyboard.type("typed ");
    await keys("Control+z");
    await page().evaluate(async () => {
      harness.layout.setZoom(1.25);
      harness.layout.setZoom(1);
      harness.layout.setMode("pages");
      await harness.layout.whenComplete();
    });
    expect(await starts()).toEqual(before);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("opens in web view", async () => {
    const info = await page().evaluate(async () => {
      const { content } = harness;
      const { doc, parts } = content.report(40);
      await harness.open(doc, parts, { mode: "web" });
      const { bottom } = harness.view.dom.lastElementChild!.getBoundingClientRect();
      return { ...harness.layout.info, tall: bottom > 10_000, hidden: getComputedStyle(harness.view.dom.lastElementChild!).contentVisibility };
    });
    expect(info).toMatchObject({ mode: "web", complete: true, tall: true, hidden: "visible" });
  });
});

describe("scrolling", () => {
  it("goes to a page, reports the current one and draws only what is near", async () => {
    const result = await page().evaluate(async () => {
      const { content } = harness;
      const { doc, parts } = content.report(60);
      await harness.open(doc, parts);
      const { layout } = harness;
      const found: number[] = [];
      let most = 0;
      for (const number of [1, 30, 55, 2, layout.info.pageCount]) {
        layout.scrollToPage(number);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        found.push(layout.info.currentPage);
        most = Math.max(most, document.querySelectorAll(".dl-sheet").length);
      }
      return { found, most, count: layout.info.pageCount, last: harness.infos.at(-1)!.currentPage };
    });
    expect(result.found).toEqual([1, 30, 55, 2, result.count]);
    expect(result.last).toBe(result.count);
    expect(result.most).toBeLessThan(6);
  });
});
