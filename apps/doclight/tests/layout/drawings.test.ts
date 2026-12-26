// @vitest-environment node
/** The place of what is drawn outside the editor: in the line, floating, in cells, headers and notes, on paper, and with nothing of its own in the document. */
import { afterEach, describe, expect, it } from "vitest";
import type { NodeJson } from "@/model/document";
import { browserSuite } from "./suite";

const { page, drift, keys } = browserSuite();
afterEach(() => page().evaluate(() => { harness.drawing = null; }));

const EXTENT = '<wp:extent cx="1905000" cy="952500"/>';
const GRAPHIC = '<a:graphic><a:graphicData><c:chart r:id="rId5"/></a:graphicData></a:graphic>';
const INLINE = `<w:drawing><wp:inline>${EXTENT}${GRAPHIC}</wp:inline></w:drawing>`;
const FLOATING = '<w:drawing><wp:anchor behindDoc="0"><wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH>' +
  `<wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>${EXTENT}<wp:wrapSquare wrapText="bothSides"/>${GRAPHIC}</wp:anchor></w:drawing>`;
const raw = (xml = INLINE): NodeJson => ({ type: "rawInline", attrs: { xml, label: "chart", text: "", links: null } });

/** Opens blocks made with `make`. The drawing has a gradient found by its id and a class that the page uses too, and comes `late` or at once. */
const open = (make: string, objects: NodeJson[], { late = false, lacks = false } = {}) => page().evaluate(async ({ make, objects, late, lacks }) => {
  harness.drawing = () => {
    const html = `<svg width="400" height="200" style="position:absolute"><defs><linearGradient id="g"><stop stop-color="#0000ff"/></linearGradient></defs><rect class="p" width="400" height="200"/></svg>` +
      (lacks ? '<div data-lacks="radar"></div>' : "");
    const drawing = { html, css: ".p{fill:url(#g)}", width: 400, height: 200, lacks: lacks ? ["radar"] : [] };
    return late ? new Promise((resolve) => setTimeout(resolve, 150, drawing)) : drawing;
  };
  const parts = harness.content.plainParts();
  const doc = new Function("content", "parts", "objects", `return ${make}`)(harness.content, parts, objects) as NodeJson;
  await harness.open(doc, parts);
  harness.layout.flush();
}, { make, objects, late, lacks });
/** Boxes of the drawings and what is inside, wherever they are. */
const boxes = (where: string) => page().evaluate((where) => [...document.querySelectorAll<HTMLElement>(`${where} .dl-raw-inline`)].map((host) => {
  const box = host.getBoundingClientRect();
  const drawn = host.shadowRoot?.querySelector("rect");
  const inside = drawn?.getBoundingClientRect();
  return {
    size: [Math.round(box.width), Math.round(box.height)], fill: drawn ? getComputedStyle(drawn).fill : null,
    fits: !!inside && Math.abs(inside.left - box.left) < 0.6 && Math.abs(inside.top - box.top) < 0.6 && Math.abs(inside.right - box.right) < 0.6 && Math.abs(inside.bottom - box.bottom) < 0.6,
  };
}), where);
const DRAWN = { size: [200, 100], fill: 'url("#g")', fits: true };
const TEXT = ".dl-stage>.ProseMirror";

describe("drawings of kept objects", () => {
  it.each([
    ["in the line", "content.doc(content.p([content.text('a'), objects[0], content.text('b')]))", INLINE],
    ["floating, with text around", "content.doc(content.p([objects[0], content.text('word '.repeat(200))]), ...content.lines(3))", FLOATING],
    ["alone in its paragraph", "content.doc(content.p([objects[0]]), ...content.lines(3))", INLINE],
    ["with text of its own", "(objects[0].attrs.text = 'inside', content.doc(content.p([content.text('a'), objects[0], content.text('b')])))", INLINE.replace("</wp:inline>", '<w:sym w:char="F0FC"/></wp:inline>')],
  ])("%s, in the size of the document, the same early or late", async (_name, make, xml) => {
    await open(make, [raw(xml)]);
    expect(await boxes(TEXT)).toEqual([DRAWN]);
    expect(await drift()).toBeLessThan(0.2);
    const text = () => page().evaluate(() => harness.flowLines().map(({ left, top }) => [Math.round(left), Math.round(top)]));
    const early = await text();
    await open(make, [raw(xml)], { late: true });
    expect((await boxes(TEXT))[0].fill).toBeNull();
    // The grey box takes the same room, so nothing moves when the drawing comes.
    expect(await text()).toEqual(early);
    await expect.poll(() => boxes(TEXT)).toEqual([DRAWN]);
    expect(await text()).toEqual(early);
    expect(await drift()).toBeLessThan(0.2);
  });

  it("alone in its paragraph, takes the line of a picture, as in Word", async () => {
    const lines = async (object: NodeJson) => {
      await open("content.doc(content.p([objects[0]], { spacing: { line: 276, lineRule: 'auto' } }), ...content.lines(3))", [object]);
      return page().evaluate((text) => document.querySelectorAll(`${text}>p`)[1].getBoundingClientRect().top - document.querySelector(`${text}>p`)!.getBoundingClientRect().top, TEXT);
    };
    expect(await lines(raw())).toBeCloseTo(await lines({ type: "image", attrs: { mediaId: "none", width: 1905000, height: 952500 } }), 1);
  });

  it("in the line, leaves the room of its shadow as Word does", async () => {
    const at = async (effect: string) => {
      await open("content.doc(content.p([objects[0], content.text('b')]), ...content.lines(1))", [raw(INLINE.replace("<a:graphic>", `${effect}<a:graphic>`))]);
      return page().evaluate((text) => {
        const [object, next] = [document.querySelector(`${text} .dl-drawn`)!, document.querySelectorAll(`${text}>p`)[1]].map((item) => item.getBoundingClientRect());
        const paragraph = document.querySelector(`${text}>p`)!.getBoundingClientRect();
        const word = document.createRange();
        word.selectNodeContents([...document.querySelector(`${text}>p`)!.childNodes].at(-1)!);
        return [object.left - paragraph.left, word.getBoundingClientRect().left - paragraph.left, next.top - paragraph.top].map(Math.round);
      }, TEXT);
    };
    const [left, text, below] = await at("");
    expect(await at('<wp:effectExtent l="38100" t="95250" r="47625" b="190500"/>')).toEqual([left + 4, text + 9, below + 30]);
  });

  it.each(["a drawing", "a picture"])("goes whole to the next page, with others like %s in its paragraph", async (kind) => {
    const object = kind === "a drawing" ? raw(INLINE.replace(EXTENT, '<wp:extent cx="3810000" cy="3810000"/>')) : { type: "image", attrs: { mediaId: "none", width: 3810000, height: 3810000 } };
    // Too wide to share a line, and only two fit in a page. What is around the three is only as tall as its letters.
    await open("content.doc(content.p([objects[0], objects[0], objects[0]]))", [{ ...object, marks: [{ type: "bold" }] }]);
    const place = await page().evaluate((text) => {
      const sheets = [...document.querySelectorAll(".dl-sheet")].map((sheet) => sheet.getBoundingClientRect());
      return [...document.querySelectorAll(`${text} :is(.dl-drawn, .dl-image-box)`)].map((item) => {
        const { top, bottom } = item.getBoundingClientRect();
        return sheets.findIndex((sheet) => top > sheet.top && bottom < sheet.bottom);
      });
    }, TEXT);
    expect(place).toEqual([0, 0, 1]);
  });

  it("above and below the text, stays in the page where it fits when its paragraph has nothing else", async () => {
    const xml = FLOATING.replace(EXTENT, '<wp:extent cx="3810000" cy="4762500"/>').replace('<wp:wrapSquare wrapText="bothSides"/>', "<wp:wrapTopAndBottom/>");
    await open("content.doc(...content.lines(5), content.p([objects[0]]), ...content.lines(3))", [raw(xml)]);
    expect(await page().evaluate(() => harness.layout.info.pageCount)).toBe(1);
  });

  it("in a cell", async () => {
    await open("content.doc({type:'table',attrs:{grid:[6000]},content:[{type:'tableRow',content:[{type:'tableCell',content:[content.p([objects[0]])]}]}]}, content.p('x'))", [raw()]);
    expect(await boxes(`${TEXT} td`)).toEqual([DRAWN]);
  });

  it("in a text box, also while it is written in", async () => {
    const shape = "{type:'shape',attrs:{geometry:'rect',width:3810000,height:1905000,fill:null,stroke:null,anchor:null,textDoc:content.doc(content.p([content.text('box'), objects[0]]))}}";
    await open(`content.doc(content.p([${shape}]))`, [raw()]);
    expect(await boxes(`${TEXT} .dl-textbox`)).toEqual([DRAWN]);
    await page().locator(`${TEXT} .dl-textbox p`).click({ position: { x: 5, y: 95 } });
    expect(await page().locator(`${TEXT} .dl-textbox-editor`).count()).toBe(1);
    expect(await boxes(`${TEXT} .dl-textbox`)).toEqual([DRAWN]);
  });

  it("wider than the text keeps its size, and what is turned goes out of its box", async () => {
    const wide = INLINE.replace("1905000", "7620000");
    await open("content.doc(content.p([objects[0]]), ...content.lines(2))", [raw(wide)]);
    expect((await boxes(TEXT))[0]).toMatchObject({ size: [800, 100], fits: true });
    await page().evaluate(async (object) => {
      harness.drawing = () => ({ html: '<div class="t" style="position:absolute;width:200px;height:100px;transform:rotate(90deg);background:#f00"></div>', width: 200, height: 100, lacks: [] });
      await harness.open(harness.content.doc(harness.content.p("above ".repeat(60)), harness.content.p([object as never])), harness.content.plainParts());
      harness.layout.flush();
    }, raw());
    // Turned, it takes 50 pixels more above and below. The one that is hit there is the paragraph or the object, so look at the paint.
    const { left, top, width } = await page().evaluate((text) => {
      const { left, top, width } = document.querySelector(`${text} .dl-drawn`)!.getBoundingClientRect();
      return { left, top, width };
    }, TEXT);
    const shot = await page().screenshot({ clip: { x: left + width / 2 - 2, y: top - 40, width: 4, height: 4 } });
    const red = await page().evaluate(async (bytes) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${bytes}`)).blob());
      const pen = new OffscreenCanvas(4, 4).getContext("2d")!;
      pen.drawImage(image, 0, 0);
      return [...pen.getImageData(1, 1, 1, 1).data];
    }, shot.toString("base64"));
    expect(red).toEqual([255, 0, 0, 255]);
  });

  it("in a header, in every page, also when it comes late", async () => {
    const make = "(parts.stories = { h: { kind: 'header', doc: content.doc(content.p([objects[0]])) } }, parts.sections.final = { ...parts.sections.final, headers: { default: 'h' } }, content.doc(content.p('one'), content.p('two', { pageBreakBefore: true })))";
    await open(make, [raw()], { late: true });
    await expect.poll(() => boxes(".dl-page .dl-story")).toEqual([DRAWN, DRAWN]);
  });

  it("in a footer, says the numbers of each page, also when there are more", async () => {
    await page().evaluate(async (object) => {
      const { content } = harness;
      const field = (code: string) => `<b data-field="${code}">9</b>`;
      harness.drawing = () => ({
        html: ["PAGE", "PAGE \\* roman", "PAGE \\* Arabic \\* MERGEFORMAT", "NUMPAGES", "SECTION", "SECTIONPAGES", "AUTHOR"].map(field).join(" "), width: 200, height: 100, lacks: [],
      });
      const parts = content.plainParts();
      parts.stories = { f: { kind: "footer", doc: content.doc(content.p([object as never])) } };
      const { final } = parts.sections;
      parts.sections = { first: { ...final, id: "first", footers: { default: "f" } }, final: { ...final, pageNumbers: { format: "upperRoman", start: 4 } } };
      await harness.open(content.doc(content.p("one"), content.p("two", { pageBreakBefore: true, sectionId: "first" }), content.p("three")), parts);
      harness.layout.flush();
    }, raw());
    const text = (where: string) => page().evaluate((where) => [...document.querySelectorAll(`${where} .dl-drawn`)].map((host) => host.shadowRoot!.querySelector(".dl-in")!.textContent), where);
    // Only the pages near the window are there.
    const said = async () => {
      const found = [];
      for (let number = 1; number <= await page().evaluate(() => harness.layout.info.pageCount); number += 1) {
        await page().evaluate((number) => harness.layout.scrollToPage(number), number);
        found.push(...await text(`.dl-page[data-page="${number}"] .dl-story`));
      }
      return found;
    };
    expect(await said()).toEqual(["1 i 1 3 1 2 9", "2 ii 2 3 1 2 9", "IV iv 4 3 2 1 9"]);
    await page().evaluate(() => {
      harness.view.dispatch(harness.view.state.tr.insertText("word ".repeat(1000), 2));
      harness.layout.flush();
    });
    expect(await said()).toEqual(["1 i 1 4 1 3 9", "2 ii 2 4 1 3 9", "3 iii 3 4 1 3 9", "IV iv 4 4 2 1 9"]);
    await page().evaluate(() => { void harness.print(); });
    await page().waitForFunction(() => document.documentElement.dataset.print === "ready");
    expect(await text("body>:last-child")).toEqual(["1 i 1 4 1 3 9", "2 ii 2 4 1 3 9", "3 iii 3 4 1 3 9", "IV iv 4 4 2 1 9"]);
    await page().evaluate(() => { harness.endPrint(); delete document.documentElement.dataset.print; });
  });

  it("goes to paper, and printing waits for it", async () => {
    await open("content.doc(content.p([objects[0]]), content.p([objects[1], content.text('word '.repeat(60))]))", [raw(), raw(FLOATING)], { late: true });
    await page().evaluate(() => { void harness.print(); });
    await page().waitForFunction(() => document.documentElement.dataset.print === "ready");
    expect(await boxes("body>:last-child")).toEqual([DRAWN, DRAWN]);
    // What the screen has is hidden now, and the gradient of the copy is its own.
    await page().evaluate(() => { harness.endPrint(); delete document.documentElement.dataset.print; });
  });

  it("says what is left as a box, is selected by a click, and leaves nothing in the document", async () => {
    await open("content.doc(content.p([content.text('a'), objects[0]]))", [raw()], { lacks: true });
    const before = await page().evaluate(() => JSON.stringify(harness.view.state.doc));
    expect(before).not.toContain("svg");
    expect(await page().evaluate((text) => document.querySelector(`${text} .dl-drawn`)!.shadowRoot!.querySelector("[data-lacks]")!.textContent, TEXT)).toBe("chart");
    await page().locator(`${TEXT} .dl-drawn`).click();
    expect(await page().evaluate(() => [harness.view.state.selection.from, harness.view.state.selection.to])).toEqual([2, 3]);
    expect(await page().locator(`${TEXT} .dl-drawn.ProseMirror-selectednode`).count()).toBe(1);
    await keys("Delete", "Control+z");
    expect(await page().evaluate(() => JSON.stringify(harness.view.state.doc))).toBe(before);
    expect(await boxes(TEXT)).toEqual([DRAWN]);
  });

  it("paints a shape under its text, which turns with it, and stretches it while it is resized", async () => {
    const raw = '<w:drawing><wp:inline><wps:wsp><wps:spPr><a:xfrm rot="5400000"><a:ext cx="1905000" cy="952500"/></a:xfrm><a:prstGeom prst="ellipse"/><a:gradFill/></wps:spPr></wps:wsp></wp:inline></w:drawing>';
    const shape: NodeJson = { type: "shape", attrs: { geometry: "ellipse", width: 1905000, height: 952500, raw, textDoc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "in it" }] }] } } };
    const plain: NodeJson = { type: "shape", attrs: { geometry: "rect", width: 1905000, height: 952500, fill: "FF0000", stroke: null } };
    await page().evaluate(async ([shape, plain]) => {
      const asked: unknown[] = [];
      Object.assign(window, { asked });
      harness.drawing = (source) => {
        asked.push(source.shape?.width);
        const [width, height] = [Number(source.shape!.width) / 9525, Number(source.shape!.height) / 9525];
        return new Promise((resolve) => setTimeout(resolve, 100, { html: `<svg width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#ffffff"/></svg>`, width, height, lacks: [] }));
      };
      const { content } = harness;
      await harness.open(content.doc(content.p([shape as never, content.text(" and "), plain as never])), content.plainParts());
      harness.layout.flush();
    }, [shape, plain]);
    const look = () => page().evaluate((text) => {
      const dom = document.querySelector<HTMLElement>(`${text} .dl-shape`)!;
      const rect = dom.querySelector(".dl-painted")?.shadowRoot!.querySelector("rect")!.getBoundingClientRect();
      const box = dom.getBoundingClientRect();
      return {
        asked: (window as unknown as { asked: unknown[] }).asked, box: Math.round(box.width), painted: rect ? Math.round(rect.width) : null,
        sketch: Boolean(dom.querySelector("svg")), turn: dom.querySelector<HTMLElement>(".dl-textbox")!.style.transform,
        fits: !!rect && Math.abs(rect.top - box.top) < 0.6 && Math.abs(rect.bottom - box.bottom) < 0.6,
      };
    }, TEXT);
    expect(await look()).toMatchObject({ painted: null, sketch: true, turn: "rotate(90deg)" });
    await expect.poll(look).toEqual({ asked: [1905000], box: 200, painted: 200, sketch: false, turn: "rotate(90deg)", fits: true });
    expect(await page().locator(`${TEXT} .dl-shape`).nth(1).locator(".dl-painted").count()).toBe(0);

    await page().evaluate(() => { harness.editor.commands.setNodeSelection(1); });
    const handle = (await page().locator(`${TEXT} .dl-resize`).nth(4).boundingBox())!;
    await page().mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page().mouse.down();
    await page().mouse.move(handle.x + handle.width / 2 + 100, handle.y + handle.height / 2 + 50);
    // Nothing is drawn again until the button is up.
    expect(await look()).toMatchObject({ asked: [1905000], box: 300, painted: 300, fits: true });
    await page().mouse.up();
    expect(await look()).toMatchObject({ box: 300, painted: 300, fits: true, sketch: false });
    await expect.poll(async () => (await look()).asked).toEqual([1905000, 2857500]);
    await expect.poll(() => page().evaluate((text) => document.querySelector<HTMLElement>(`${text} .dl-painted`)!.style.transform, TEXT)).toBe("");
    expect(await look()).toMatchObject({ box: 300, painted: 300, fits: true });
  });

  it("keeps the grey box when there is no drawing", async () => {
    await page().evaluate(async (object) => {
      harness.drawing = () => Promise.reject(new Error("no"));
      await harness.open(harness.content.doc(harness.content.p([object as never])), harness.content.plainParts());
    }, raw());
    expect(await page().locator(`${TEXT} .dl-raw-object`).count()).toBe(1);
  });
});
