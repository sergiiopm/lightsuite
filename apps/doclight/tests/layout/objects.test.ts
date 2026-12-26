// @vitest-environment node
/** Frames, drop caps and the objects of headers and footers. */
import { afterEach, describe, expect, it } from "vitest";
import { parseFloating } from "@/layout/floating";
import { parseFrame } from "@/layout/frames";
import type { NodeJson } from "@/model/document";
import { browserSuite } from "./suite";

const { page, drift } = browserSuite();

const WATERMARK = '<w:r><w:pict><v:shapetype id="t" coordsize="21600,21600"><v:formulas><v:f eqn="sum 1 0 0"/></v:formulas><v:path textpathok="t"/></v:shapetype>' +
  '<v:shape style="position:absolute;margin-left:0;margin-top:0;width:300pt;height:75pt;rotation:315;z-index:-5;' +
  'mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin" ' +
  'fillcolor="silver" stroked="f"><v:fill opacity=".5"/><v:textpath style="font-family:&quot;Calibri&quot;" string="DRAFT"/></v:shape></w:pict></w:r>';

describe("objects kept as XML", () => {
  it("reads drawings", () => {
    const xml = '<w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="9525" behindDoc="1"><wp:positionH relativeFrom="page"><wp:align>right</wp:align></wp:positionH>' +
      '<wp:positionV relativeFrom="paragraph"><wp:posOffset>-9525</wp:posOffset></wp:positionV><wp:extent cx="952500" cy="1905000"/><wp:wrapSquare wrapText="bothSides"/></wp:anchor></w:drawing>';
    expect(parseFloating(xml)).toEqual({
      width: 100, height: 200,
      anchor: { wrap: "square", hRel: "page", vRel: "paragraph", hAlign: "right", vOffset: -9525, behind: true, dist: { t: 0, r: 9525, b: 0, l: 114300 } },
    });
  });
  it("reads old drawings, but not the old copy of an inline one", () => {
    expect(parseFloating(WATERMARK)).toMatchObject({
      width: 400, height: 100, anchor: { wrap: "none", hRel: "margin", vRel: "margin", hAlign: "center", vAlign: "center", behind: true },
    });
    expect(parseFloating(`<mc:Choice><wp:inline/></mc:Choice>${WATERMARK}`)).toBeNull();
    expect(parseFloating("<w:object/>")).toBeNull();
  });
  it("reads a line, which has two ends and no size", () => {
    const line = '<w:pict><v:line style="position:absolute;z-index:1" from="1in,20pt" to="0,20pt"><v:stroke/></v:line></w:pict>';
    expect(parseFloating(line)).toMatchObject({ width: 96, height: 1, anchor: { hOffset: 0, vOffset: 254000, behind: false } });
  });
  it("reads frames", () => {
    expect(parseFrame('<w:framePr w:dropCap="drop" w:lines="4" w:hSpace="60" w:wrap="around" w:vAnchor="text" w:hAnchor="text"/>'))
      .toMatchObject({ dropLines: 4, anchor: { wrap: "square", hRel: "column", vRel: "paragraph", dist: { r: 38100 } } });
    expect(parseFrame('<w:framePr w:w="2000" w:wrap="around" w:hAnchor="margin" w:vAnchor="text" w:xAlign="right" w:y="1"/>'))
      .toMatchObject({ dropLines: 0, width: 2000, anchor: { hRel: "margin", hAlign: "right", vOffset: 635 } });
  });
});

const framed = (framePr: string, first: string, before = 2, mark = {}) => page().evaluate(async ({ framePr, first, before, mark }) => {
  const { content } = harness;
  const letter = content.p([{ type: "text", text: first, marks: [{ type: "fontSize", attrs: mark }].filter(() => Object.keys(mark).length) }], { rawPPr: framePr } as never);
  await harness.open(content.doc(...content.lines(before), letter, content.p("beside ".repeat(100).trim()), ...content.lines(4, "After")), content.plainParts());
  const { view, layout } = harness;
  layout.flush();
  const frame = document.querySelector<HTMLElement>(".ProseMirror .dl-frame")!.getBoundingClientRect();
  const beside = document.querySelector<HTMLElement>(".ProseMirror .dl-frame ~ p:not(.dl-frame)")!;
  const lines = harness.flowLines().filter(({ text }) => text.startsWith("beside")).map(({ left }) => Math.round(left));
  const info = layout.pageInfo(layout.pageAt(harness.posOf("beside")))!;
  const stage = view.dom.getBoundingClientRect();
  return {
    lines, page: info.page, framePage: layout.pageAt(harness.posOf(first)), width: frame.width, left: frame.left - beside.getBoundingClientRect().left,
    x: frame.left - stage.left - info.left, y: frame.top - stage.top - info.top,
  };
}, { framePr, first, before, mark });

describe("frames", () => {
  it("wraps as many lines as the drop cap takes", async () => {
    const { lines, width } = await framed('<w:pPr><w:framePr w:dropCap="drop" w:lines="3" w:wrap="around" w:vAnchor="text" w:hAnchor="text"/></w:pPr>', "X");
    expect(lines.slice(0, 5)).toEqual([Math.round(width), Math.round(width), Math.round(width), 0, 0]);
    expect(await drift()).toBeLessThan(0.2);
  });
  it("leaves the text alone when the letter is in the margin", async () => {
    const { lines, left, width } = await framed('<w:pPr><w:framePr w:dropCap="margin" w:lines="3" w:wrap="around" w:vAnchor="text" w:hAnchor="page"/></w:pPr>', "X");
    expect(new Set(lines)).toEqual(new Set([0]));
    expect(left).toBeCloseTo(-width, 0);
  });
  it("leaves the space of the paragraphs around a drop cap as it is without it", async () => {
    const between = await page().evaluate(async () => {
      const { content } = harness;
      const cap = content.p("X", { rawPPr: '<w:pPr><w:framePr w:dropCap="drop" w:lines="3" w:wrap="around" w:vAnchor="text" w:hAnchor="text"/></w:pPr>' } as never);
      const gap = async (middle: ReturnType<typeof content.p>[]) => {
        await harness.open(content.doc(content.p("Above", { spaceAfter: 160 }), ...middle, content.p("beside ".repeat(100).trim(), { spaceBefore: 240 })), content.plainParts());
        harness.layout.flush();
        const [above, below] = [...harness.view.dom.querySelectorAll("p:not(.dl-frame)")].map((el) => el.getBoundingClientRect());
        return below.top - above.bottom;
      };
      return [await gap([]), await gap([cap])];
    });
    expect(between[0]).toBeCloseTo(16, 0);
    expect(between[1]).toBeCloseTo(between[0], 1);
    expect(await drift()).toBeLessThan(0.2);
  });
  it("never leaves the letter on the page before", async () => {
    for (const before of [47, 48, 49, 50, 51]) {
      const found = await framed('<w:pPr><w:framePr w:dropCap="drop" w:lines="3" w:wrap="around" w:vAnchor="text" w:hAnchor="text"/></w:pPr>', "X", before);
      expect(found.framePage).toBe(found.page);
      expect(await drift()).toBeLessThan(0.2);
    }
  });
  it("places a frame on the page", async () => {
    const found = await framed('<w:pPr><w:framePr w:w="1500" w:h="600" w:hRule="exact" w:wrap="around" w:vAnchor="page" w:hAnchor="page" w:x="3000" w:y="12000"/></w:pPr>', "X");
    expect([found.x, found.y, found.width].map(Math.round)).toEqual([200, 800, 100]);
  });
});

const story = (paragraphs: NodeJson[], kind: "header" | "footer" = "header") => page().evaluate(async ({ paragraphs, kind }) => {
  const { content } = harness;
  const parts = content.plainParts();
  parts.stories = { s: { kind, doc: content.doc(...paragraphs) } };
  parts.sections.final = { ...parts.sections.final, [kind === "header" ? "headers" : "footers"]: { default: "s" } };
  await harness.open(content.doc(...content.lines(3)), parts);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const sheet = document.querySelector(".dl-sheet")!;
  const origin = sheet.getBoundingClientRect();
  const place = (el: Element | null | undefined) => {
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return { x: Math.round(rect.left - origin.left), y: Math.round(rect.top - origin.top), width: Math.round(rect.width), height: Math.round(rect.height) };
  };
  const over = document.querySelector<HTMLElement>(`.dl-over .dl-story[data-kind=${kind}]`)!;
  const info = harness.layout.pageInfo(1)!;
  return {
    text: place(over.querySelector("p:not(.dl-story-frame)")), over: place(over), frame: place(over.querySelector(".dl-story-frame")),
    object: place(sheet.querySelector(".dl-anchored")), drawn: sheet.querySelector(".dl-anchored")?.shadowRoot?.querySelector("text")?.textContent ?? null,
    images: over.querySelectorAll("img").length, hidden: [...over.querySelectorAll(".dl-anchored")].every((el) => getComputedStyle(el).visibility === "hidden"),
    bodyTop: Math.round(info.bodyTop), printed: harness.layout.buildPrint().querySelectorAll(".dl-print-page > .dl-story-behind .dl-anchored").length,
  };
}, { paragraphs, kind });
const para = (content: NodeJson[], attrs = {}): NodeJson => ({ type: "paragraph", attrs, content });
const image = (anchor: Record<string, unknown> | null): NodeJson => ({ type: "image", attrs: { mediaId: "x", width: 952500, height: 1905000, anchor } });

describe("objects of a cell", () => {
  it("take the cell for their page, as Word does", async () => {
    const at = (h: string, v = "paragraph", where = "<wp:posOffset>95250</wp:posOffset>") => ({ type: "rawInline", attrs: { label: "chart", text: "", xml:
      `<w:drawing><wp:anchor layoutInCell="0"><wp:positionH relativeFrom="${h}">${where}</wp:positionH><wp:positionV relativeFrom="${v}">${where.replace("right", "bottom")}</wp:positionV><wp:extent cx="95250" cy="95250"/><wp:wrapNone/></wp:anchor></w:drawing>` } });
    const right = "<wp:align>right</wp:align>";
    const objects = [at("page"), at("margin"), at("column"), at("leftMargin"), at("rightMargin"), at("page", "page"), at("page", "bottomMargin", right), at("margin", "margin", right)];
    const found = await page().evaluate(async (objects) => {
      const { content } = harness;
      const cell = (...inside: unknown[]) => ({ type: "tableCell", content: inside });
      const read = async (compatibilityMode: number) => {
        const parts = content.plainParts();
        parts.settings.compatibilityMode = compatibilityMode;
        await harness.open(content.doc(content.p("above"), { type: "table", attrs: { grid: [3000, 3000] }, content: [{ type: "tableRow", content: [cell(content.p("a")), cell(content.p("b"), content.p(objects as never))] }] } as never, content.p("x")), parts);
        harness.layout.flush();
        const td = document.querySelectorAll<HTMLElement>(".dl-stage > .ProseMirror td")[1];
        const [box, own] = [td.getBoundingClientRect(), td.querySelectorAll("p")[1].getBoundingClientRect()];
        const css = getComputedStyle(td);
        return {
          width: box.width, from: parseFloat(css.paddingLeft), to: parseFloat(css.paddingRight), line: own.top - box.top,
          at: [...td.querySelectorAll(".dl-raw-object")].map((el) => { const r = el.getBoundingClientRect(); return [r.left - box.left, r.top - box.top]; }),
        };
      };
      return [await read(15), await read(14)];
    }, objects);
    const [{ width, from, to, line, at: places }, old] = found;
    const wanted = [[10, line + 10], [from + 10, line + 10], [from + 10, line + 10], [10, line + 10], [width - to + 10, line + 10], [10, 10], [width - 10, 0], [width - to - 10, 0]];
    expect(from).toBeGreaterThan(0);
    for (const [index, [x, y]] of wanted.entries()) {
      expect(Math.abs(places[index][0] - x), `x of ${index}`).toBeLessThan(1);
      expect(Math.abs(places[index][1] - y), `y of ${index}`).toBeLessThan(1);
    }
    // Before Word 2013 an object can ask for the page.
    expect(old.at[0][0]).toBeLessThan(-100);
  });
});

describe("objects of headers and footers", () => {
  afterEach(() => page().evaluate(() => { harness.drawing = null; }));
  it("draws a watermark under the text without taking room", async () => {
    await page().evaluate(() => {
      harness.drawing = async () => ({ html: "<svg><text>DRAFT</text></svg>", width: 400, height: 100, lacks: [] });
    });
    const found = await story([para([{ type: "rawInline", attrs: { xml: WATERMARK, label: "textBox", text: "" } }, { type: "text", text: "Head" }])]);
    expect(found.bodyTop).toBe(94);
    expect(found.drawn).toBe("DRAFT");
    expect([found.object!.width, found.object!.height]).toEqual([400, 100]);
    expect(found.hidden).toBe(true);
    expect(found.printed).toBe(1);
  });
  it("in a cell go by the cell", async () => {
    const xml = '<w:drawing><wp:anchor><wp:positionH relativeFrom="page"><wp:posOffset>95250</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>95250</wp:posOffset></wp:positionV><wp:extent cx="95250" cy="95250"/><wp:wrapNone/></wp:anchor></w:drawing>';
    const cell = (content: NodeJson[]) => ({ type: "tableCell", content });
    await story([{ type: "table", attrs: { grid: [3000, 3000] }, content: [{ type: "tableRow", content: [cell([para([])]), cell([para([{ type: "rawInline", attrs: { xml, label: "chart", text: "" } }])])] }] } as NodeJson, para([{ type: "text", text: "Head" }])]);
    const found = await page().evaluate(() => {
      const td = document.querySelectorAll(".dl-over .dl-story td")[1];
      const [cell, object] = [td, td.querySelector(".dl-raw-object")!].map((el) => el.getBoundingClientRect());
      return [object.left - cell.left, object.top - cell.top].map(Math.round);
    });
    expect(found).toEqual([10, 10]);
  });
  it("draws inline images, which make the header taller", async () => {
    const found = await story([para([image(null)])]);
    expect(found.images).toBe(1);
    expect(found.bodyTop).toBeGreaterThan(240);
  });
  it("places an image on the page and wraps the header beside it", async () => {
    const dist = { t: 0, b: 0, l: 0, r: 95250 };
    const free = await story([para([image({ wrap: "none", hRel: "page", vRel: "page", hOffset: 190500, vOffset: 285750 }), { type: "text", text: "Head" }])]);
    expect(free.object).toEqual({ x: 20, y: 30, width: 100, height: 200 });
    expect(free.bodyTop).toBe(94);
    const square = await story([para([image({ wrap: "square", hRel: "margin", vRel: "paragraph", hOffset: 0, vOffset: 0, dist }), { type: "text", text: "Head" }])]);
    expect(square.object!.x).toBe(113);
  });
  it("puts a framed page number at the side, on the line of the text", async () => {
    const found = await story([
      para([{ type: "field", attrs: { kind: "page", instr: "PAGE" }, content: [{ type: "text", text: "1" }] }],
        { rawPPr: '<w:pPr><w:framePr w:wrap="around" w:vAnchor="text" w:hAnchor="margin" w:xAlign="right" w:y="1"/></w:pPr>' }),
      para([{ type: "text", text: "Foot" }]),
    ], "footer");
    expect(Math.abs(found.frame!.x + found.frame!.width - (794 - 113.5))).toBeLessThanOrEqual(1);
    expect(Math.abs(found.frame!.y - found.text!.y)).toBeLessThanOrEqual(1);
    expect(found.over!.height).toBeLessThan(25);
  });
});
