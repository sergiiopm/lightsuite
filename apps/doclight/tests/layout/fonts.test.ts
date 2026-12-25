// @vitest-environment node
/** Fonts that are not in Windows: they arrive late, or never. */
import { expect, it } from "vitest";
import { browserSuite } from "./suite";
import { hasCloudFonts, officeFont } from "./office-fonts";

const { page, session, drift } = browserSuite();

it.skipIf(!hasCloudFonts)(`lays out again when a font arrives late${hasCloudFonts ? "" : ", SKIPPED: this PC has no fonts of Office"}`, async () => {
  const narrow = officeFont("Aptos Narrow")!;
  // The same bytes under a name that no other test uses.
  const result = await page().evaluate(async ([font]) => {
    const { content } = harness;
    const text = "The harbour of Eastwick handles most of the freight of the region. ".repeat(8).trim();
    const marks = [{ type: "font", attrs: { name: "Late Narrow" } }];
    const late = Array.from({ length: 40 }, () => ({ type: "paragraph", content: [{ type: "text", text, marks }] }));
    await harness.open(content.doc(...late), content.plainParts());
    const before = harness.layout.info.pageCount;
    harness.core.declareFonts([{ ...font, name: "Late Narrow" }]);
    await harness.core.loadFonts([{ name: "Late Narrow", bold: false, italic: false }]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await harness.layout.whenComplete();
    const span = harness.view.dom.querySelector<HTMLElement>("p span")!;
    return { before, after: harness.layout.info.pageCount, line: Number.parseFloat(getComputedStyle(span).getPropertyValue("--dl-fr")) };
  }, [narrow]);
  expect(result.after).toBeLessThan(result.before);
  expect(result.line).toBe(1.2207);
  expect(await drift()).toBeLessThan(0.4);
});

it("draws Aptos as wide and as high as it is on a PC without it", async () => {
  const target = await session().open();
  const result = await target.evaluate(async () => {
    const names = ["Aptos", "Aptos Display", "Aptos Narrow"];
    harness.core.declareFonts(names.map((name) => ({ name, installed: false, faces: [] })));
    await harness.core.loadFonts(names.map((name) => ({ name, bold: false, italic: false })));
    const pen = document.createElement("canvas").getContext("2d")!;
    const width = (font: string) => {
      pen.font = `1000px ${font}`;
      return pen.measureText("The quick brown fox jumps over the lazy dog").width;
    };
    const probe = document.body.appendChild(document.createElement("div"));
    probe.textContent = "Hg";
    return names.map((name) => {
      probe.style.cssText = `position:absolute;font:1000px "${name}";line-height:normal`;
      return [width(`"${name}"`) / width('"Segoe UI"'), probe.getBoundingClientRect().height / 1000, harness.core.fontRatio(name)];
    });
  });
  expect(result.map(([width]) => Math.round(width * 1000))).toEqual([971, 905, 893]);
  for (const [, height, line] of result) {
    expect(line).toBe(1.2207);
    expect(height).toBeCloseTo(line, 2);
  }
});

it("counts only the fonts of the text", async () => {
  const found = await page().evaluate(() => {
    const { content, core } = harness;
    const parts = content.plainParts();
    const base = parts.styles.styles[parts.styles.defaultParagraphStyle];
    parts.styles.styles.Unused = { id: "Unused", name: "Unused", type: "paragraph", run: { font: "Nobody" } };
    parts.styles.styles.Title = { id: "Title", name: "Title", type: "paragraph", basedOn: base.id, run: { font: "Titles", bold: true } };
    parts.footnotes = { 2: content.doc({ type: "paragraph", content: [{ type: "text", text: "Note", marks: [{ type: "font", attrs: { name: "Notes" } }] }] }) };
    const body = content.doc(content.p("Head", { styleId: "Title" }), content.p([{ type: "text", text: "x", marks: [{ type: "font", attrs: { name: "Mine" } }, { type: "italic", attrs: { on: true } }] }]));
    return core.usedFonts(body, parts).map(({ name, bold, italic }) => `${name}${bold ? " bold" : ""}${italic ? " italic" : ""}`).sort();
  });
  expect(found).toEqual(expect.arrayContaining(["Mine italic", "Notes", "Titles bold"]));
  expect(found).not.toContain("Nobody");
});

it("gives a paragraph written in another font the lines of that font, and its number the font of the style", async () => {
  const result = await page().evaluate(async () => {
    const { content } = harness;
    const text = "The harbour of Eastwick handles most of the freight. ".repeat(12).trim();
    const written = (font: string | null) => ({ type: "paragraph", content: [{ type: "text", text, ...(font && { marks: [{ type: "font", attrs: { name: font } }] }) }] });
    await harness.open(content.doc(written(null), written("Cambria"), written("Georgia")), content.plainParts());
    return [...harness.view.dom.querySelectorAll("p")].map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = new Set([...range.getClientRects()].filter(({ width }) => width > 5).map(({ top }) => Math.round(top)));
      return el.getBoundingClientRect().height / lines.size / Number.parseFloat(getComputedStyle(el).fontSize) / Number(getComputedStyle(el).getPropertyValue("--dl-lm"));
    });
  });
  for (const [index, ratio] of [1.2207, 1.1724, 1.1362].entries()) expect(result[index]).toBeCloseTo(ratio, 2);
});
