// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { NodeJson } from "@/model/document";
import type { Attrs } from "./harness/content";
import { browserSuite } from "./suite";

const { page, drift } = browserSuite();

/** `[text, attributes]`, or a number for so many numbered lines. A line break inside is `\n`, a page break `\f`, a column break `\v`. */
type Block = number | [text: string, attrs?: Attrs];

/** First line of each page and how far below the top margin it starts. 52 plain lines fill a page. */
const open = (blocks: Block[], parts?: string) => page().evaluate(async ({ blocks, parts }) => {
  const { content } = harness;
  const kinds: Record<string, string> = { "\n": "hardBreak", "\f": "pageBreak", "\v": "columnBreak" };
  let line = 0;
  const body: NodeJson[] = blocks.flatMap((block) => (typeof block === "number"
    ? Array.from({ length: block }, () => content.p(`Line ${(line += 1)}`))
    : [content.p(block[0].split(/([\n\f\v])/).filter(Boolean).map((piece): NodeJson =>
      (kinds[piece] ? { type: kinds[piece] } : content.text(piece))), block[1])]));
  const own = content.plainParts();
  if (parts) Object.assign(own.sections.final, JSON.parse(parts));
  await harness.open(content.doc(...body), own);
  const { layout, view } = harness;
  return Array.from({ length: layout.info.pageCount }, (_, index) => {
    const info = layout.pageInfo(index + 1)!;
    const resolved = view.state.doc.resolve(info.from + (view.state.doc.resolve(info.from).depth ? 0 : 1));
    const text = view.state.doc.textBetween(resolved.pos, resolved.end(), "", "\n").split("\n")[0];
    const { top } = view.coordsAtPos(resolved.pos, 1);
    const stage = view.dom.getBoundingClientRect().top;
    return `${text} @${Math.abs(Math.round((top - stage - info.top - info.bodyTop) / 5) * 5)}`;
  });
}, { blocks, parts });

const para = (name: string, count: number) => Array.from({ length: count }, (_, index) => `${name}${index + 1}`).join("\n");

describe("paragraphs", () => {
  it.each<[string, Block[], string[]]>([
    ["fills a page with 52 lines", [53], ["Line 1", "Line 53"]],
    ["cuts a paragraph leaving two lines on each side", [50, [para("A", 4)]], ["Line 1", "A3"]],
    ["moves one more line when the next page would get a single one", [49, [para("A", 4)]], ["Line 1", "A3"]],
    ["never cuts three lines", [50, [para("A", 3)]], ["Line 1", "A1"]],
    ["moves a paragraph that would leave its first line alone", [51, [para("A", 5)]], ["Line 1", "A1"]],
    ["leaves single lines when widow control is off", [51, [para("A", 3), { widowControl: false }]], ["Line 1", "A2"]],
    ["keeps the lines of a paragraph together", [45, [para("A", 10), { keepLines: true }]], ["Line 1", "A1"]],
    ["cuts a paragraph longer than a page even so", [5, [para("A", 60), { keepLines: true }]], ["Line 1", "A1", "A53"]],
    ["keeps a heading with the next paragraph", [51, ["Head", { keepNext: true }], ["Body"]], ["Line 1", "Head"]],
    ["keeps a chain of headings together", [48, ["H1", { keepNext: true }], ["H2", { keepNext: true }], ["H3", { keepNext: true }], [para("A", 3)]], ["Line 1", "H1"]],
    ["starts a chain longer than a page on a new one, as Word", [2, ...Array.from({ length: 60 }, (_, index): Block => [`K${index + 1}`, { keepNext: true }]), ["End"]], ["Line 1", "K1", "K53"]],
    ["starts a page before a paragraph that asks for it", [3, ["New", { pageBreakBefore: true }]], ["Line 1", "New"]],
    ["breaks inside a paragraph", [2, ["before\fafter"], 2], ["Line 1", "after"]],
    ["breaks after a paragraph", [2, ["before\f"], ["after"]], ["Line 1", "after"]],
    ["goes on after two breaks in a row", [1, ["a\f\fb"]], ["Line 1", "b", "b"]],
    ["treats a column break without columns as a page break", [1, ["a\vb"]], ["Line 1", "b"]],
  ])("%s", async (_name, blocks, expected) => {
    const pages = await open(blocks);
    expect(pages.map((item) => item.replace(/ @.*/, ""))).toEqual(expected);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("drops the space above a paragraph at the top of a page, as Word, but not on the first one", async () => {
    const space = { spaceBefore: 600 };
    expect(await open([52, ["Next", space]])).toEqual(["Line 1 @0", "Next @0"]);
    expect(await open([3, ["Next", { ...space, pageBreakBefore: true }]])).toEqual(["Line 1 @0", "Next @0"]);
    expect(await open([["First", space], 3])).toEqual(["First @40"]);
  });
});

describe("columns", () => {
  const two = JSON.stringify({ columns: { count: 2, space: 720, separator: true } });

  it("fills one column after the other and draws the line between them", async () => {
    expect(await open([110], two)).toEqual(["Line 1 @0", "Line 105 @0"]);
    const result = await page().evaluate(() => {
      const { view, layout } = harness;
      layout.scrollToPage(1);
      const at = (value: string) => (view.nodeDOM(harness.posOf(value) - 1) as HTMLElement).getBoundingClientRect();
      const [a, b, c] = [at("Line 1"), at("Line 53"), at("Line 52")];
      return { side: b.left - a.left, top: b.top - a.top, bottom: c.bottom > b.top + 800, rules: document.querySelectorAll('.dl-page[data-page="1"] .dl-column-rule').length };
    });
    expect(result.side).toBeGreaterThan(280);
    expect(result).toMatchObject({ top: expect.closeTo(0, 1), bottom: true, rules: 1 });
    expect(await drift()).toBeLessThan(0.2);
  });

  it("goes to the next column at a column break", async () => {
    await open([3, ["a\vb"], 2], two);
    const [a, b] = await page().evaluate(() => ["Line 1", "b"].map((value) => {
      const { left, top } = harness.view.coordsAtPos(harness.posOf(value), 1);
      return { left, top };
    }));
    expect(b.left - a.left).toBeGreaterThan(280);
    expect(b.top).toBeCloseTo(a.top, 0);
  });

  it("levels the columns before a continuous section", async () => {
    const tops = await page().evaluate(async () => {
      const { content } = harness;
      const parts = content.plainParts();
      const base = parts.sections.final;
      parts.sections = { a: { ...base, id: "a", columns: { count: 2, space: 720, separator: false } }, final: { ...base, type: "continuous" } };
      await harness.open(content.doc(...content.lines(9), content.p("Line 10", { sectionId: "a" }), content.p("After")), parts);
      return ["Line 1", "Line 6", "Line 5", "After"].map((value) => harness.view.coordsAtPos(harness.posOf(value), 1).top);
    });
    expect(tops[1]).toBeCloseTo(tops[0], 0);
    expect(tops[3]).toBeCloseTo(tops[2] + 17.9, 0);
    expect(await drift()).toBeLessThan(0.2);
  });
});

describe("tables", () => {
  /** Rows of text, one line each unless a cell says how many. */
  const table = (before: number, rows: { lines?: number; header?: boolean; cantSplit?: boolean; keepNext?: boolean; height?: number; span?: number }[]) =>
    page().evaluate(async ({ before, rows }) => {
      const { content } = harness;
      const body = rows.map(({ lines = 1, header, cantSplit, keepNext, height, span }, index) => {
        const covered = rows.some((row, at) => row.span && at < index && index < at + row.span);
        const first = content.cell(Array.from({ length: lines }, (_, line) => content.p(`R${index + 1}.${line + 1}`, keepNext ? { keepNext } : {})));
        const merged = [content.p(`M${index + 1}`, keepNext ? { keepNext } : {})];
        return content.row([
          ...(covered ? [] : [content.cell(merged, span ? { rowspan: span } : {})]), first,
        ], { ...(header && { header }), ...(cantSplit && { cantSplit }), ...(height && { height: { value: height, rule: "atLeast" } }) });
      });
      await harness.open(content.doc(...content.lines(before), content.table(body, 2), ...content.lines(3, "After")), content.plainParts());
      const exported = harness.exportLayout();
      const pages: string[] = [];
      for (const { page, text } of exported.paragraphs) if (/^R|^After/.test(text)) pages[page - 1] = `${pages[page - 1] ? `${pages[page - 1].split(" ")[0]} ` : ""}${text}`;
      return Array.from(pages, (value) => value || undefined);
    }, { before, rows });
  const rows = (count: number, options = {}) => Array.from({ length: count }, () => ({ ...options }));

  it("goes on between rows", async () => {
    const [first, second] = await table(40, rows(20));
    expect(first).toMatch(/^R1\.1 R1[12]\.1$/);
    expect(second).toMatch(/^R1[23]\.1 After$|^R1[23]\.1 After 3$/);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("cuts a tall row, and moves it whole when it must not be cut", async () => {
    const cut = await table(40, [{}, { lines: 20 }, {}]);
    expect(cut[0]).toMatch(/^R1\.1 R2\.1\d$/);
    expect(await drift()).toBeLessThan(0.2);
    const whole = await table(40, [{}, { lines: 20, cantSplit: true }, {}]);
    expect(whole[0]).toBe("R1.1");
    expect(whole[1]).toMatch(/^R2\.1 /);
  });

  it("cuts a row taller than a page even when it must not be cut", async () => {
    const pages = await table(1, [{ lines: 130, cantSplit: true }]);
    // Word also starts it on a page of its own.
    expect(pages).toEqual([undefined, "R1.1 R1.52", "R1.53 R1.104", "R1.105 After 3"]);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("keeps rows together when their text asks for it", async () => {
    const pages = await table(47, [{ keepNext: true }, { keepNext: true }, { keepNext: true }, { keepNext: true }, { keepNext: true }, {}]);
    expect(pages[0]).toBeUndefined();
    expect(pages[1]).toMatch(/^R1\.1 /);
  });

  it("repeats the header rows above the rest of the table", async () => {
    const pages = await table(40, [{ header: true }, { header: true }, ...rows(120)]);
    expect(pages.length).toBeGreaterThan(3);
    const shown = await page().evaluate(async () => {
      const { layout, view } = harness;
      const found = [];
      for (const number of [1, 2, 3]) {
        layout.scrollToPage(number);
        const root = document.querySelector(`.dl-over .dl-page[data-page="${number}"]`)!;
        const copy = root.querySelector(".dl-table-repeat");
        // The spacer is part of the row, so look at its text.
        const row = view.coordsAtPos(layout.pageInfo(number)!.from + 3, 1);
        found.push(copy && { text: copy.textContent, meets: Math.abs(copy.getBoundingClientRect().bottom - row.top) < 3 });
      }
      return found;
    });
    expect(shown).toEqual([null, { text: "M1R1.1M2R2.1", meets: true }, { text: "M1R1.1M2R2.1", meets: true }]);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("breaks inside vertically merged cells", async () => {
    const pages = await table(45, [{}, { span: 12 }, ...rows(12)]);
    expect(pages).toHaveLength(2);
    expect(pages[0]).toMatch(/^R1\.1 R\d\.1$/);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("respects the height of a row across pages", async () => {
    const pages = await table(45, [{ height: 1000 }, { height: 3000, cantSplit: true }, {}]);
    expect(pages[1]).toMatch(/^R2\.1 /);
    expect(await drift()).toBeLessThan(0.2);
  });
});

describe("floating objects", () => {
  const float = (before: number, anchor: Record<string, unknown>) => page().evaluate(async ({ before, anchor }) => {
    const { content } = harness;
    const image = { type: "image", attrs: {
      mediaId: "x", width: 1905000, height: 1905000,
      anchor: { hRel: "column", vRel: "paragraph", hOffset: 0, vOffset: 0, wrap: "square", behind: false, dist: { t: 0, b: 0, l: 114300, r: 114300 }, ...anchor },
    } };
    await harness.open(content.doc(...content.lines(before), content.p([image, content.text("Host ".repeat(120))]), ...content.lines(30, "After")), content.plainParts());
    const { view, layout } = harness;
    const stage = view.dom.getBoundingClientRect();
    const rect = document.querySelector(".dl-anchored")!.getBoundingClientRect();
    const hostPos = harness.posOf("Host");
    const host = view.coordsAtPos(hostPos, 1);
    const info = layout.pageInfo(layout.pageAt(hostPos))!;
    return {
      page: info.page, x: Math.round(rect.left - stage.left - info.left), y: Math.round(rect.top - stage.top - info.top),
      top: Math.round(rect.top - host.top), beside: Math.round(host.left - rect.right), left: Math.round(host.left - stage.left - info.left),
    };
  }, { before, anchor });

  it("puts text beside a square object", async () => {
    const result = await float(3, {});
    expect(result).toMatchObject({ page: 1, x: 113 });
    expect(Math.abs(result.top)).toBeLessThan(4);
    expect(result.beside).toBeGreaterThanOrEqual(11);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("puts text under an object that takes the whole width", async () => {
    const result = await float(3, { wrap: "topAndBottom" });
    expect(result.top).toBeLessThan(-190);
    expect(result.left).toBe(113);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("does not move text for an object in front or behind", async () => {
    for (const anchor of [{ wrap: "none" }, { wrap: "none", behind: true }]) {
      const result = await float(3, anchor);
      expect(result.left).toBe(113);
      expect(Math.abs(result.top)).toBeLessThan(4);
    }
  });

  it("places an object from the corner of the page", async () => {
    expect(await float(60, { hRel: "page", vRel: "page", hOffset: 952500, vOffset: 1905000, wrap: "none" })).toMatchObject({ page: 2, x: 100, y: 200 });
  });

  it("goes with its paragraph to the next page", async () => {
    const result = await float(51, {});
    expect(result.page).toBe(2);
    expect(Math.abs(result.top)).toBeLessThan(4);
    expect(await drift()).toBeLessThan(0.2);
  });
});
