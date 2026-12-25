// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { DocumentParts } from "@/model/document";
import { browserSuite } from "./suite";

const { page, drift, frame } = browserSuite();

/** Opens numbered lines with these headers and footers. Story ids are their own text. */
const open = (count: number, sections: { headers?: Record<string, string>; footers?: Record<string, string>; titlePage?: boolean }[], options: { evenAndOdd?: boolean; tall?: Record<string, number> } = {}) =>
  page().evaluate(async ({ count, sections, options }) => {
    const { content } = harness;
    const parts = content.plainParts();
    const base = parts.sections.final;
    parts.settings = { ...parts.settings, evenAndOddHeaders: Boolean(options.evenAndOdd) };
    const stories: DocumentParts["stories"] = {};
    const body = [];
    parts.sections = {};
    for (const [index, { headers = {}, footers = {}, titlePage = false }] of sections.entries()) {
      const id = index === sections.length - 1 ? "final" : `s${index}`;
      parts.sections[id] = { ...base, id, headers, footers, titlePage };
      for (const [kind, ids] of [["header", headers], ["footer", footers]] as const) {
        for (const name of Object.values(ids)) {
          stories[name] = { kind, doc: content.doc(...content.lines(options.tall?.[name] ?? 1, name).map((line, at) => (at ? line : content.p(name)))) };
        }
      }
      body.push(...content.lines(count, `S${index}`), ...(id === "final" ? [] : [content.p("", { sectionId: id })]));
    }
    parts.stories = stories;
    await harness.open(content.doc(...body), parts);
  }, { count, sections, options });

/** What each page shows above and below. */
const shown = () => page().evaluate(async () => {
  const { layout } = harness;
  const found: string[] = [];
  for (let number = 1; number <= layout.info.pageCount; number += 1) {
    layout.scrollToPage(number);
    const root = document.querySelector(`.dl-over .dl-page[data-page="${number}"]`)!;
    const text = (kind: string) => root.querySelector(`.dl-story[data-kind=${kind}] p`)?.textContent ?? "-";
    found.push(`${text("header")}/${text("footer")}`);
  }
  return found;
});

describe("headers and footers", () => {
  it("shows first, even and default, and later sections inherit", async () => {
    await open(130, [
      { headers: { default: "H", first: "First", even: "Even" }, footers: { default: "F" }, titlePage: true },
      { headers: { default: "H2" } },
    ], { evenAndOdd: true });
    // Section 2 has no first page of its own and takes the even header and the footer from section 1.
    expect(await shown()).toEqual(["First/-", "Even/-", "H/F", "Even/-", "H2/F", "Even/-"]);
  });

  it("numbers pages in every page and updates the total", async () => {
    await page().evaluate(async () => {
      const { doc, parts } = harness.content.report(4);
      await harness.open(doc, parts);
    });
    const count = await page().evaluate(() => harness.layout.info.pageCount);
    expect(await shown()).toEqual(Array.from({ length: count }, (_, index) => `Annual report/Page ${index + 1} of ${count}`));
    await page().evaluate(async () => {
      const { view } = harness;
      view.dispatch(view.state.tr.insertText("much more text ".repeat(500), 3));
      harness.layout.flush();
    });
    const more = await page().evaluate(() => harness.layout.info.pageCount);
    expect(more).toBeGreaterThan(count);
    expect((await shown()).at(-1)).toBe(`Annual report/Page ${more} of ${more}`);
  });

  it("pushes the text down when the header is tall, and up for the footer, only where they show", async () => {
    await open(60, [{ headers: { default: "H", first: "Tall" }, footers: { default: "F", first: "Deep" }, titlePage: true }], { tall: { Tall: 12, Deep: 8 } });
    const pages = await page().evaluate(() => {
      const { layout, view } = harness;
      return [1, 2].map((number) => {
        layout.scrollToPage(number);
        const root = document.querySelector(`.dl-over .dl-page[data-page="${number}"]`)!;
        const sheet = root.getBoundingClientRect();
        const box = (kind: string) => root.querySelector(`.dl-story[data-kind=${kind}]`)!.getBoundingClientRect();
        const info = layout.pageInfo(number)!;
        const first = (view.nodeDOM(info.from) as HTMLElement).getBoundingClientRect();
        const last = (view.nodeDOM(view.state.doc.resolve(info.to - 1).before(1)) as HTMLElement).getBoundingClientRect();
        return { gapAbove: first.top - box("header").bottom, gapBelow: box("footer").top - last.bottom, top: first.top - sheet.top };
      });
    });
    expect(pages[0].gapAbove).toBeCloseTo(0, 0);
    expect(pages[0].gapBelow).toBeGreaterThanOrEqual(-0.5);
    expect(pages[0].gapBelow).toBeLessThan(20);
    expect(pages[1].top).toBeCloseTo(94.5, 0);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("follows a header changed from outside, also when it gets taller", async () => {
    await open(60, [{ headers: { default: "H" } }]);
    const change = (lines: number) => page().evaluate((lines) => {
      const { content, core, editor, layout } = harness;
      core.run(editor, core.setStory("stories", "H", content.doc(...content.lines(lines, "New"))));
      layout.flush();
      return [layout.pageInfo(1)!.bodyTop, layout.pageInfo(1)!.to];
    }, lines);
    const [top, end] = await change(1);
    expect((await shown())[0]).toBe("New 1/-");
    const [lower, earlier] = await change(20);
    expect(lower).toBeGreaterThan(top + 200);
    expect(earlier).toBeLessThan(end);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("offers a place to edit on double click and keeps it while scrolling and typing", async () => {
    await open(120, [{ headers: { default: "H" }, footers: {} }]);
    const at = await page().evaluate(() => {
      const { left, top, width } = document.querySelector(".dl-over .dl-page")!.getBoundingClientRect();
      return { x: left + width / 2, y: top + 50 };
    });
    await page().mouse.dblclick(at.x, at.y);
    expect(await page().evaluate(() => harness.edits)).toEqual([{
      page: 1, kind: "header", variant: "default", storyId: "H", sectionId: "final", inherited: false,
    }]);
    const result = await page().evaluate(async () => {
      const { layout, view } = harness;
      const host = layout.beginStoryEdit(1, "header")!;
      const shown = document.querySelector<HTMLElement>(".dl-over .dl-story[data-kind=header]")!;
      const { left, top } = shown.getBoundingClientRect();
      const mine = host.getBoundingClientRect();
      const hidden = shown.style.visibility;
      host.append("editor");
      layout.scrollToPage(3);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      view.dispatch(view.state.tr.insertText("x", 1));
      layout.flush();
      const alive = host.isConnected;
      layout.scrollToPage(1);
      layout.endStoryEdit();
      return {
        close: Math.abs(left - mine.left) + Math.abs(top - mine.top), hidden, alive, gone: !host.isConnected,
        back: getComputedStyle(document.querySelector(".dl-over .dl-story[data-kind=header]")!).visibility,
        opacity: view.dom.style.opacity,
      };
    });
    expect(result).toEqual({ close: expect.closeTo(0, 0), hidden: "hidden", alive: true, gone: true, back: "visible", opacity: "" });
    // A page without a footer can get one.
    expect(await page().evaluate(() => {
      const host = harness.layout.beginStoryEdit(2, "footer");
      harness.layout.endStoryEdit();
      return Boolean(host);
    })).toBe(true);
  });
});

describe("tab stops", () => {
  /** Edges of the text after each tab, from the left margin, in twips. */
  const edges = (selector: string) => page().evaluate((selector) => {
    const paragraph = document.querySelector<HTMLElement>(selector)!;
    const { left } = paragraph.getBoundingClientRect();
    return [...paragraph.querySelectorAll<HTMLElement>(".dl-tab")].map((tab) => {
      const range = document.createRange();
      range.setStartAfter(tab);
      const next = tab.parentElement!.querySelector(".dl-tab ~ .dl-tab");
      if (next && next !== tab) range.setEndBefore(next);
      else range.setEnd(paragraph, paragraph.childNodes.length);
      const rects = [...range.getClientRects()].filter((rect) => rect.width);
      return { from: Math.round((Math.min(...rects.map((rect) => rect.left)) - left) * 15), to: Math.round((Math.max(...rects.map((rect) => rect.right)) - left) * 15), leader: tab.dataset.leader };
    });
  }, selector);
  const near = (value: number, wanted: number) => expect(Math.abs(value - wanted)).toBeLessThan(12);

  it("reaches the right margin on every page, whatever the page number", async () => {
    await page().evaluate(async () => {
      const { content } = harness;
      const parts = content.plainParts();
      const base = parts.sections.final;
      parts.sections.final = { ...base, footers: { default: "f" }, headers: { default: "h" } };
      const width = base.page.width - base.margins.left - base.margins.right;
      const field = (kind: string) => ({ type: "field", attrs: { kind, instr: kind }, content: [content.text("1")] });
      const tab = { type: "tab" };
      parts.stories = {
        f: { kind: "footer", doc: content.doc(content.p([content.text("Text"), tab, field("page"), content.text(" of "), field("numPages")], { tabs: [{ pos: width, align: "right" }] })) },
        h: { kind: "header", doc: content.doc(content.p([content.text("L"), tab, content.text("In the middle"), tab, content.text("Right")], { tabs: [{ pos: width / 2, align: "center" }, { pos: width, align: "right", leader: "dot" }] })) },
      };
      await harness.open(content.doc(...content.lines(560)), parts);
    });
    const width = await page().evaluate(() => harness.layout.pageInfo(1)!.width * 15 - 2 * 113.39 * 15);
    for (const number of [1, 2, 11]) {
      await page().evaluate((number) => harness.layout.scrollToPage(number), number);
      const root = `.dl-over .dl-page[data-page="${number}"]`;
      const [footer] = await edges(`${root} .dl-story[data-kind=footer] p`);
      near(footer.to, width);
      const [middle, right] = await edges(`${root} .dl-story[data-kind=header] p`);
      near((middle.from + middle.to) / 2, width / 2);
      near(right.to, width);
      expect([middle.leader, right.leader]).toEqual([undefined, "dot"]);
    }
  });

  it("follows decimal, default and hanging stops in notes", async () => {
    await page().evaluate(async () => {
      const { content } = harness;
      const tab = { type: "tab" };
      const footnotes = { a: content.doc(
        content.p([content.text("n"), tab, content.text("1234.56")], { tabs: [{ pos: 4000, align: "decimal" }] }),
        content.p([content.text("n"), tab, content.text("x")]),
        content.p([content.text("n"), tab, content.text("x")], { indentLeft: 500, firstLine: -500, tabs: [{ pos: 3000, align: "right" }] }),
      ) };
      await harness.open(content.doc(content.p([content.text("x"), content.footnote("a")])), content.plainParts({ footnotes }));
    });
    const line = (index: number) => edges(`.dl-note-slice p:nth-of-type(${index})`);
    const [number] = await line(1);
    const point = await page().evaluate(() => {
      const paragraph = document.querySelector(".dl-note-slice p")!;
      const text = [...paragraph.childNodes].at(-1)!;
      const range = document.createRange();
      range.setStart(text, 0);
      range.setEnd(text, 4);
      return Math.round((range.getBoundingClientRect().right - paragraph.getBoundingClientRect().left) * 15);
    });
    near(point, 4000);
    expect(number.to).toBeGreaterThan(4100);
    near((await line(2))[0].from, 708);
    near((await line(3))[0].from, 500);
  });
});

/** Lines of text; those listed have notes with so many lines. */
const notes = (count: number, at: Record<number, number[]>, kind: "footnote" | "endnote" = "footnote") =>
  page().evaluate(async ({ count, at, kind }) => {
    const { content } = harness;
    let next = 0;
    const store: Record<string, ReturnType<typeof content.doc>> = {};
    const body = content.lines(count);
    for (const [line, sizes] of Object.entries(at)) {
      const refs = sizes.map((size) => {
        const id = String((next += 1));
        store[id] = content.doc(content.p(Array.from({ length: size }, (_, index) => index).flatMap((index) =>
          index ? [{ type: "hardBreak" }, content.text(`note ${id} line ${index + 1}`)] : [content.text(`note ${id} line 1`)])));
        return { type: kind === "footnote" ? "footnoteRef" : "endnoteRef", attrs: { noteId: id } };
      });
      body[Number(line) - 1] = content.p([content.text(`Line ${line}`), ...refs]);
    }
    await harness.open(content.doc(...body), content.plainParts(kind === "footnote" ? { footnotes: store } : { endnotes: store }));
    const { layout } = harness;
    return Array.from({ length: layout.info.pageCount }, (_, index) => {
      const info = layout.pageInfo(index + 1)!;
      return { notes: info.notes, endnotes: info.endnotes, last: info.to < 0 ? "" : harness.view.state.doc.resolve(info.to - 1).parent.textContent };
    });
  }, { count, at, kind });

describe("footnotes", () => {
  it("keeps each note on the page of its reference and shortens the text", async () => {
    const plain = await notes(80, {});
    const pages = await notes(80, { 5: [1], 48: [2] });
    expect(pages[0].notes.map(({ id }) => id)).toEqual(["1", "2"]);
    expect(Number(pages[0].last.slice(5))).toBeLessThan(Number(plain[0].last.slice(5)) - 3);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("moves the line with its note when the note does not fit", async () => {
    const [first, second] = await notes(80, { 51: [1] });
    expect(first.notes).toEqual([]);
    expect(first.last).toBe("Line 50");
    expect(second.notes.map(({ id }) => id)).toEqual(["1"]);
  });

  it("carries a long note over to the next page", async () => {
    const pages = await notes(80, { 40: [30] });
    expect(pages[0].notes[0]).toMatchObject({ id: "1", from: 0 });
    expect(pages[1].notes[0]).toEqual({ id: "1", from: pages[0].notes[0].to, to: 30 });
    expect(await drift()).toBeLessThan(0.2);
  });

  it("goes on in new pages when the notes are longer than the text", async () => {
    const pages = await notes(3, { 2: [140] });
    expect(pages.length).toBe(3);
    expect(pages.at(-1)!.notes.at(-1)!.to).toBe(140);
  });

  it("renumbers the notes already on screen", async () => {
    await notes(20, { 10: [1] });
    await page().evaluate(() => {
      const { core, editor, layout } = harness;
      harness.caret(3);
      core.run(editor, core.insertNote("footnote"));
      layout.flush();
          });
    await frame();
    expect(await page().evaluate(() => [...document.querySelectorAll(".dl-note-slice")].map((slice) => slice.querySelector(".dl-note-num")!.textContent)))
      .toEqual(["1", "2"]);
  });

  it("tells about a click on a note and opens it in place", async () => {
    await page().evaluate(async () => {
      const { content } = harness;
      const footnotes = { a: content.doc(content.p("First note")), b: content.doc(content.p("Second note")) };
      await harness.open(content.doc(...content.lines(5), content.p([content.text("x"), content.footnote("a"), content.footnote("b")])),
        content.plainParts({ footnotes }), {});
      harness.layout.scrollToPage(1);
      document.querySelector("#scroller")!.scrollTop = 500;
    });
    await frame();
    const box = (await page().locator('.dl-note-slice[data-note="a"]').boundingBox())!;
    await page().mouse.click(box.x + 40, box.y + box.height / 2);
    expect(await page().evaluate(() => harness.noteClicks)).toEqual([{ kind: "footnote", id: "a", page: 1 }]);
    const result = await page().evaluate(async () => {
      const { layout, content, core, editor } = harness;
      const slice = document.querySelector<HTMLElement>('.dl-note-slice[data-note="a"]')!;
      const before = slice.getBoundingClientRect();
      const host = layout.beginNoteEdit("footnote", "a")!;
      const start = host.getBoundingClientRect();
      const inner = document.createElement("div");
      inner.style.height = "80px";
      host.append(inner);
      const grown = host.getBoundingClientRect();
      // Saving while it is open: the note grows and the editor stays over it.
      core.run(editor, core.setStory("footnotes", "a", content.doc(...content.lines(5, "Longer"))));
      layout.flush();
      const area = layout.pageInfo(1)!.notes;
      const saved = host.getBoundingClientRect();
      const alive = host.isConnected;
      layout.endNoteEdit();
      return {
        same: [start.left - before.left, start.top - before.top, start.width - before.width], up: Math.round(start.bottom - grown.bottom),
        taller: Math.round(grown.height), alive, saved: Math.round(saved.bottom - start.bottom), lines: area[0].to,
        text: document.querySelector('.dl-note-slice[data-note="a"]')!.textContent, missing: layout.beginNoteEdit("footnote", "zz"),
      };
    });
    expect(result).toEqual({
      same: [0, expect.closeTo(0, 0), 0], up: 0, taller: 80, alive: true, saved: 0, lines: 5,
      text: expect.stringContaining("Longer 5"), missing: null,
    });
  });
});

describe("endnotes", () => {
  it("puts them after the text, numbered in roman", async () => {
    const pages = await notes(20, { 3: [2], 9: [1] }, "endnote");
    expect(pages).toHaveLength(1);
    expect(pages[0].endnotes).toEqual([{ id: "1", from: 0, to: 2 }, { id: "2", from: 0, to: 1 }]);
    const place = await page().evaluate(() => {
      const { view } = harness;
      const last = view.dom.lastElementChild!.getBoundingClientRect();
      const slices = [...document.querySelectorAll<HTMLElement>('.dl-note-slice[data-kind="endnote"]')];
      return { below: slices[0].getBoundingClientRect().top - last.bottom, labels: slices.map((slice) => slice.querySelector(".dl-note-num")!.textContent) };
    });
    // One line for the rule.
    expect(place.below).toBeCloseTo(17.9, 0);
    expect(place.labels).toEqual(["i", "ii"]);
  });

  it("adds pages for them, and takes them away", async () => {
    const pages = await notes(50, { 3: [1], 9: [120] }, "endnote");
    expect(pages.map(({ endnotes }) => endnotes)).toEqual([
      [{ id: "1", from: 0, to: 1 }], [{ id: "2", from: 0, to: 51 }], [{ id: "2", from: 51, to: 102 }], [{ id: "2", from: 102, to: 120 }],
    ].map((slices, index) => (index ? slices : expect.anything())));
    const result = await page().evaluate(() => {
      const { layout, view } = harness;
      const signature = JSON.stringify(layout.signature());
      layout.invalidate();
      layout.flush();
      const equal = JSON.stringify(layout.signature()) === signature;
      const at = harness.posOf("Line 9") + 6;
      view.dispatch(view.state.tr.delete(at, at + 1));
      layout.flush();
      const without = layout.info.pageCount;
      harness.undo();
      layout.flush();
      return { equal, without, back: JSON.stringify(layout.signature()) === signature };
    });
    expect(result).toEqual({ equal: true, without: 1, back: true });
  });

  it("shares the last page with footnotes", async () => {
    const result = await page().evaluate(async () => {
      const { content } = harness;
      const parts = content.plainParts({ footnotes: { 1: content.doc(content.p("foot")) }, endnotes: { 1: content.doc(...content.lines(60, "end")) } });
      await harness.open(content.doc(...content.lines(30), content.p([content.text("a"), content.footnote("1"), { type: "endnoteRef", attrs: { noteId: "1" } }])), parts);
      harness.layout.scrollToPage(1);
      const first = document.querySelector('.dl-page[data-page="1"]')!;
      const rect = (kind: string) => first.querySelector(`.dl-note-slice[data-kind=${kind}]`)!.getBoundingClientRect();
      return { room: rect("footnote").top - rect("endnote").bottom, pages: harness.layout.info.pageCount };
    });
    expect(result.room).toBeGreaterThan(17);
    expect(result.pages).toBe(2);
  });
});
