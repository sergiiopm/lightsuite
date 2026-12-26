// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { NodeJson } from "@/model/document";
import { startSession, type Session } from "./session";

let session: Session;
beforeAll(async () => {
  session = await startSession();
}, 60_000);
afterAll(() => session?.close());
afterEach(() => expect(session.errors.splice(0)).toEqual([]));

const page = () => session.page;
const keys = async (...names: string[]) => {
  for (const name of names) await page().keyboard.press(name);
};
const texts = () => page().evaluate(() => window.dl.texts());
const caret = (text: string, offset = 0) =>
  page().evaluate(({ text, offset }) => window.dl.select(window.dl.find(text, offset)), { text, offset });
const select = (text: string) =>
  page().evaluate((text) => window.dl.select(window.dl.find(text), window.dl.find(text, text.length)), text);
const open = (body: NodeJson, lists = false) =>
  page().evaluate(({ body, lists }) => {
    const { build, core } = window.dl;
    window.dl.open(body, lists ? build.withLists({ 1: {} }) : core.createParts());
  }, { body, lists });
const p = (text = "", attrs = {}): NodeJson => ({ type: "paragraph", attrs, content: text ? [{ type: "text", text }] : [] });
const doc = (...content: NodeJson[]): NodeJson => ({ type: "doc", content });
const cell = (text: string): NodeJson => ({ type: "tableCell", content: [p(text)] });
const track = () => page().evaluate(() => window.dl.core.run(window.dl.editor, window.dl.core.setTrackChanges(true)));
/** Text by change, as [text, "insertion" | "deletion" | ""]. */
const changes = () => page().evaluate(() => {
  const found: [string, string][] = [];
  window.dl.editor.state.doc.descendants((node) => {
    if (node.isText) found.push([node.text!, node.marks.map((mark) => mark.type.name).filter((name) => /insertion|deletion/.test(name)).join()]);
  });
  return found;
});

describe("typing", () => {
  it("writes, splits, joins and undoes", async () => {
    await open(doc(p("Hello world")));
    await caret("Hello", 5);
    await page().keyboard.type(", big");
    await keys("Enter", "Backspace", "End", "!");
    expect(await texts()).toEqual(["Hello, big world!"]);
    expect(await page().locator(".ProseMirror p").innerText()).toBe("Hello, big world!");
    await keys("Control+z", "Control+z", "Control+z", "Control+z");
    expect(await texts()).toEqual(["Hello world"]);
  });

  it("deletes whole emoji, accents and words", async () => {
    await open(doc(p("a👨‍👩‍👧b"), p("cafe\u0301 now"), p("one two")));
    await caret("b", 0);
    await keys("Backspace");
    expect((await texts())[0]).toBe("ab");
    await caret("two", 3);
    await keys("Control+Backspace");
    expect((await texts())[2].trim()).toBe("one");
  });

  it("types accents and letters outside ASCII", async () => {
    await open(doc(p("x")));
    await caret("x", 1);
    await page().keyboard.type("ñáü€");
    await page().keyboard.insertText("🚀");
    expect(await texts()).toEqual(["xñáü€🚀"]);
  });

  it("keeps formatting toggled without a selection", async () => {
    await open(doc(p("x")));
    await caret("x", 1);
    await keys("Control+b");
    await page().keyboard.type("bold");
    await keys("Control+b");
    await page().keyboard.type("plain");
    const weights = await page().evaluate(() => {
      const bold = [...document.querySelectorAll(".ProseMirror p *")].find((node) => node.textContent === "bold")!;
      return [getComputedStyle(bold).fontWeight, getComputedStyle(document.querySelector(".ProseMirror p")!).fontWeight];
    });
    expect(weights).toEqual(["700", "400"]);
    expect(await texts()).toEqual(["xboldplain"]);
  });

  it("starts a list with a shortcut and leaves it with Enter", async () => {
    await open(doc(p("")));
    await page().evaluate(() => window.dl.select(1));
    await page().keyboard.type("1. one");
    await keys("Enter");
    await page().keyboard.type("two");
    const labels = await page().evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-num]")].map((node) => node.dataset.num));
    expect(labels).toEqual(["1.", "2."]);
    await keys("Enter", "Enter");
    await page().keyboard.type("out");
    expect(await texts()).toEqual(["one", "two", "out"]);
    expect(await page().locator("[data-num]").count()).toBe(2);
  });

  it("replaces a selection across paragraphs", async () => {
    await open(doc(p("first"), p("middle"), p("last")));
    await page().evaluate(() => window.dl.select(window.dl.find("first", 2), window.dl.find("last", 2)));
    await page().keyboard.type("X");
    expect(await texts()).toEqual(["fiXst"]);
  });
});

describe("tracked changes", () => {
  it("marks typing and deleting, and undoes them", async () => {
    await open(doc(p("Hello world")));
    await track();
    await caret("Hello", 5);
    await page().keyboard.type("!!");
    await caret("world", 5);
    await keys("Backspace", "Backspace");
    expect(await changes()).toEqual([["Hello", ""], ["!!", "insertion"], [" wor", ""], ["ld", "deletion"]]);
    await page().evaluate(() => window.dl.core.run(window.dl.editor, window.dl.core.rejectAllChanges));
    expect(await changes()).toEqual([["Hello world", ""]]);
  });

  it.each([false, true])("accepts composed text (tracked: %s)", async (tracked) => {
    await open(doc(p("Hello world")));
    if (tracked) await track();
    await caret("Hello", 5);
    const cdp = await page().context().newCDPSession(page());
    for (const text of ["n", "ni", "にほ"]) {
      await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    }
    await cdp.send("Input.insertText", { text: "日本" });
    await page().waitForTimeout(80);
    await page().keyboard.type("x");
    expect(await texts()).toEqual(["Hello日本x world"]);
    if (tracked) expect(await changes()).toEqual([["Hello", ""], ["日本x", "insertion"], [" world", ""]]);
    await cdp.detach();
  });

  it("keeps replaced text when composing over a selection", async () => {
    await open(doc(p("Hello world")));
    await track();
    await select("world");
    const cdp = await page().context().newCDPSession(page());
    await cdp.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
    await cdp.send("Input.insertText", { text: "日" });
    await page().waitForTimeout(80);
    const found = await changes();
    expect(found.filter(([, kind]) => kind !== "deletion").map(([text]) => text).join("")).toBe("Hello 日");
    expect(found.filter(([, kind]) => kind !== "insertion").map(([text]) => text).join("")).toBe("Hello world");
    await cdp.detach();
  });
});

describe("drawing", () => {
  it("applies Word's line height and paragraph spacing", async () => {
    await open(doc(
      p("exact", { line: { value: 600, rule: "exact" }, spaceAfter: 200 }),
      p("least", { line: { value: 600, rule: "atLeast" }, spaceBefore: 400, spaceAfter: 0 }),
      p("double", { line: { value: 480, rule: "auto" }, spaceAfter: 0 }), p("single", { line: { value: 240, rule: "auto" }, spaceAfter: 0 }),
    ));
    const boxes = await page().evaluate(() => [...document.querySelectorAll(".ProseMirror p")].map((node) => {
      const { top, height } = node.getBoundingClientRect();
      return { top, height };
    }));
    expect(boxes[0].height).toBeCloseTo(40, 0);
    expect(boxes[1].height).toBeCloseTo(40, 0);
    // The larger of the two spacings counts, not their sum.
    expect(boxes[1].top - boxes[0].top - 40).toBeCloseTo(400 / 15, 0);
    expect(boxes[2].height / boxes[3].height).toBeCloseTo(2, 1);
  });

  it("changes a style without touching the document's nodes", async () => {
    await open(doc(p("Title", { styleId: "Heading1" }), p("text")));
    const result = await page().evaluate(() => {
      const { core, editor } = window.dl;
      const before = editor.state.doc;
      core.run(editor, core.modifyStyle("Heading1", { run: { size: 80 } }));
      const heading = document.querySelector(".ProseMirror p")!;
      const size = getComputedStyle(heading).fontSize;
      core.run(editor, core.undo);
      return { same: before === editor.state.doc, size, undone: getComputedStyle(heading).fontSize };
    });
    expect(result.same).toBe(true);
    expect(parseFloat(result.size)).toBeCloseTo(160 / 3, 0);
    expect(parseFloat(result.undone)).toBeLessThan(40);
  });

  it("aligns tabs to their stops", async () => {
    await open(doc({
      type: "paragraph",
      attrs: { tabs: [{ pos: 3000, align: "left" }, { pos: 9000, align: "right", leader: "dot" }] },
      content: [{ type: "text", text: "a" }, { type: "tab" }, { type: "text", text: "b" }, { type: "tab" }, { type: "text", text: "end" }],
    }));
    await page().waitForTimeout(60);
    const [first, second] = await page().evaluate(() => {
      const left = document.querySelector(".ProseMirror p")!.getBoundingClientRect().left;
      return [...document.querySelectorAll(".dl-tab")].map((tab) => tab.getBoundingClientRect().right - left);
    });
    expect(first).toBeCloseTo(200, 0);
    expect(second).toBeGreaterThan(560);
    expect(second).toBeLessThan(600);
  });

  it("keeps text readable on a dark page, without changing the document", async () => {
    const run = (color: string, extra: NodeJson["marks"] = []): NodeJson =>
      ({ type: "text", text: "x", marks: [{ type: "color", attrs: { value: color } }, ...extra] });
    await open(doc(
      ...["0F4761", "000000", "C00000", "808080", "0563C1", "FFFFFF"].map((color) => ({ type: "paragraph", content: [run(color)] })),
      { type: "paragraph", content: [run("000000", [{ type: "highlight", attrs: { value: "yellow" } }])] },
      { type: "paragraph", attrs: { shading: "1F3864" }, content: [run("FFFFFF")] },
    ));
    const measure = (scheme: string) => page().evaluate((scheme) => {
      const root = document.querySelector<HTMLElement>(".ProseMirror")!;
      root.style.colorScheme = scheme;
      const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const luminance = (color: string) => {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map((value) => value / 255)
          .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const paper = scheme === "dark" ? "#1e1e1e" : "#ffffff";
      return [...root.querySelectorAll("p")].map((paragraph) => {
        const spans = [paragraph, ...paragraph.querySelectorAll("span")];
        const fill = spans.map((node) => getComputedStyle(node).backgroundColor).filter((color) => color !== "rgba(0, 0, 0, 0)").at(-1);
        const color = getComputedStyle(spans.at(-1)!).color;
        const [a, b] = [luminance(color), luminance(fill ?? paper)].sort((x, y) => y - x);
        return { color, contrast: (a + 0.05) / (b + 0.05) };
      });
    }, scheme);
    expect((await measure("light"))[0].color).toBe("rgb(15, 71, 97)");
    for (const { contrast } of await measure("dark")) expect(contrast).toBeGreaterThan(4.5);
  });

  it("draws equations as MathML", async () => {
    await open(doc({
      type: "paragraph",
      content: [{ type: "math", attrs: { omml: '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:oMath>', display: false } }],
    }));
    expect(await page().locator("math mfrac").count()).toBe(1);
  });
});

describe("objects", () => {
  const table = doc({ type: "table", attrs: { grid: [3000, 3000] }, content: [
    { type: "tableRow", content: [cell("a1"), cell("b1")] }, { type: "tableRow", content: [cell("a2"), cell("b2")] },
  ] }, p("after"));

  it("moves between cells with Tab and adds a row at the end", async () => {
    await open(table);
    await caret("a1", 2);
    await keys("Tab");
    await page().keyboard.type("X");
    await caret("b2", 2);
    await keys("Tab");
    await page().keyboard.type("new");
    expect(await texts()).toEqual(["a1", "X", "a2", "b2", "new", "", "after"]);
  });

  it("resizes a column by dragging its border", async () => {
    await open(table);
    const box = (await page().locator("td").first().boundingBox())!;
    await page().mouse.move(box.x + box.width - 1, box.y + 5);
    await page().mouse.down();
    await page().mouse.move(box.x + box.width + 39, box.y + 5, { steps: 4 });
    await page().mouse.up();
    const after = (await page().locator("td").first().boundingBox())!;
    expect(after.width - box.width).toBeCloseTo(40, -1);
    const grid = await page().evaluate(() => window.dl.editor.state.doc.firstChild!.attrs.grid as number[]);
    expect(grid[0]).toBeGreaterThan(3400);
    await keys("Control+z");
    expect((await page().locator("td").first().boundingBox())!.width).toBeCloseTo(box.width, 0);
  });

  it("resizes an image from its corner", async () => {
    await page().evaluate(() => {
      const { core } = window.dl;
      window.dl.open({ type: "doc", content: [{ type: "paragraph", content: [{ type: "image", attrs: { mediaId: "m", width: 1905000, height: 952500 } }] }] },
        core.createParts(), { resolveMedia: () => "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=" });
      window.dl.selectNode("image");
    });
    const handle = (await page().locator(".dl-resize").last().boundingBox())!;
    const box = (await page().locator(".dl-image-box").boundingBox())!;
    expect([box.width, box.height]).toEqual([200, 100]);
    const at = await page().evaluate(() => {
      const box = document.querySelector(".dl-image-box")!.getBoundingClientRect();
      const corner = [...document.querySelectorAll(".dl-resize")].map((node) => node.getBoundingClientRect())
        .find((rect) => Math.abs(rect.x + 4 - box.right) < 3 && Math.abs(rect.y + 4 - box.bottom) < 3)!;
      return { x: corner.x + 4, y: corner.y + 4 };
    });
    expect(handle.width).toBe(8);
    await page().mouse.move(at.x, at.y);
    await page().mouse.down();
    await page().mouse.move(at.x + 100, at.y + 50, { steps: 4 });
    await page().mouse.up();
    const size = await page().evaluate(() => window.dl.editor.state.doc.firstChild!.firstChild!.attrs);
    expect(size.width / 9525).toBeCloseTo(300, -1);
    expect(size.width / size.height).toBeCloseTo(2, 1);
  });

  it("edits the text inside a shape and undoes it from there", async () => {
    await page().evaluate(() => {
      const { core, editor: _old } = window.dl;
      window.dl.open({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "out" }] }] });
      core.run(window.dl.editor, core.insertShape());
    });
    // Past the time in which edits are undone together, so undoing does not reach the shape itself.
    await page().waitForTimeout(550);
    const box = page().locator(".dl-textbox");
    await box.click();
    await page().keyboard.type("inside");
    await keys("Enter");
    await page().keyboard.type("two");
    expect(await box.innerText()).toMatch(/inside\s+two/);
    const stored = () => page().evaluate(() => JSON.stringify(window.dl.editor.getJSON()));
    expect(await stored()).toContain("inside");
    await keys("Control+z");
    expect(await stored()).not.toContain("inside");
    expect(await box.innerText()).not.toContain("inside");
    // Undoing the shape too leaves the keyboard in the document.
    await keys("Control+z");
    expect(await box.count()).toBe(0);
    await page().waitForTimeout(20);
    await keys("Control+y");
    expect(await box.count()).toBe(1);
  });

  it("asks for a link with Ctrl+Shift+K", async () => {
    await page().evaluate(() => {
      const { build, core } = window.dl;
      window.dl.open(build.doc(build.p("x")), core.createParts(), { onEditLink: () => window.dl.events.push("link") });
      window.dl.select(1);
    });
    await keys("Control+Shift+K");
    expect(await page().evaluate(() => window.dl.events)).toEqual(["link"]);
  });

  it("opens links with Ctrl+click only", async () => {
    await open(doc({ type: "paragraph", content: [{ type: "text", text: "site", marks: [{ type: "link", attrs: { href: "https://example.com/" } }] }] }));
    await page().locator("a").click();
    expect(await page().evaluate(() => window.dl.events)).toEqual([]);
    await page().locator("a").click({ modifiers: ["Control"] });
    expect(await page().evaluate(() => window.dl.events)).toEqual([{ href: "https://example.com/", anchor: null }]);
  });
});

describe("clipboard", () => {
  it("brings the sections of another document, as Word does, and none of its styles twice", async () => {
    const result = await page().evaluate(() => {
      const { dl } = window;
      const { core, build: { p, doc } } = dl;
      const fire = (type: string, data: DataTransfer) =>
        dl.editor.view.dom.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }));
      const base = core.createParts();
      const own = Object.values(base.sections)[0];
      const story = (text: string) => ({ kind: "header" as const, doc: doc(p(text)) });
      const toc = { id: "TDC1", name: "toc 1", type: "paragraph" as const };
      const wide = { ...own, id: "wide", page: { width: own.page.height, height: own.page.width, orientation: "landscape" as const }, headers: { default: "h2" } };
      dl.open(doc(p("Uno", { sectionId: "tall", styleId: "TDC1" }), p("Ancho", { sectionId: "wide" }), p("Final")), {
        ...base, stories: { h1: story("Cabecera uno"), h2: story("Cabecera ancha") },
        styles: { ...base.styles, styles: { ...base.styles.styles, TDC1: toc } },
        sections: { tall: { ...own, id: "tall", headers: { default: "h1" } }, wide, [own.id]: { ...own, margins: { ...own.margins, left: 600 } } },
      }, { documentId: "a" });
      dl.select(1, dl.editor.state.doc.content.size - 1);
      const data = new DataTransfer();
      fire("copy", data);
      dl.open(doc(p("Antes"), p(), p("Despues")), { ...base, styles: { ...base.styles, styles: { ...base.styles.styles, TOC1: { ...toc, id: "TOC1" } } } }, { documentId: "b" });
      dl.select(dl.find("Antes", 5) + 2);
      fire("paste", data);
      const parts = core.getParts(dl.editor.state);
      const header = (id: string) => parts.stories[parts.sections[id].headers.default!]?.doc.content?.[0].content?.[0]?.text ?? "as before";
      const show = (text: string, id: string, style?: string) => [text, id === own.id ? "own" : parts.sections[id].page.orientation, header(id), style ?? null];
      return {
        sections: [...dl.editor.state.doc.children.filter((node) => node.attrs.sectionId).map((node) => show(node.textContent, node.attrs.sectionId, node.attrs.styleId)), show("", parts.finalSectionId)],
        left: parts.sections[own.id].margins.left === own.margins.left, texts: dl.editor.state.doc.children.map((node) => node.textContent),
        styles: Object.values(parts.styles.styles).filter((style) => style.name === "toc 1").map((style) => style.id),
      };
    });
    expect(result).toEqual({
      sections: [["Uno", "portrait", "Cabecera uno", "TOC1"], ["Ancho", "landscape", "Cabecera ancha", null], ["", "own", "as before", null]],
      left: true, texts: ["Antes", "Uno", "Ancho", "Final", "Despues"], styles: ["TOC1"],
    });
  });

  it("pasting over the end of a section leaves the next one with its footer, as Word does", async () => {
    const paste = (from: string, to: string) => page().evaluate(({ from, to }) => {
      const { dl } = window;
      const { core, build: { p, doc } } = dl;
      const fire = (type: string, data: DataTransfer) =>
        dl.editor.view.dom.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }));
      const base = core.createParts();
      const own = Object.values(base.sections)[0];
      const story = (text: string) => ({ kind: "footer" as const, doc: doc(p(text)) });
      dl.open(doc(p("Ese", { sectionId: "s" }), p("Te")), {
        ...base, stories: { f1: story("Pie S") }, sections: { s: { ...own, id: "s", footers: { default: "f1" } }, [own.id]: own },
      }, { documentId: "a" });
      dl.select(1, dl.editor.state.doc.content.size - 1);
      const data = new DataTransfer();
      fire("copy", data);
      dl.open(doc(p("Uno fin", { sectionId: "a" }), p("Dos fin", { sectionId: "b" }), p("Tres fin")), {
        ...base, stories: { fa: story("Pie A"), fb: story("Pie B") },
        sections: { a: { ...own, id: "a", footers: { default: "fa" } }, b: { ...own, id: "b", footers: { default: "fb" } }, [own.id]: own },
      }, { documentId: "b" });
      dl.select(dl.find(from, 4), dl.find(to, 4));
      fire("paste", data);
      const parts = core.getParts(dl.editor.state);
      const footer = (id: string) => parts.stories[parts.sections[id].footers.default!]?.doc.content?.[0].content?.[0]?.text ?? "as before";
      return [...dl.editor.state.doc.children.filter((node) => node.attrs.sectionId).map((node) => footer(node.attrs.sectionId)), footer(parts.finalSectionId)];
    }, { from, to });
    expect(await paste("Dos fin", "Tres fin")).toEqual(["Pie A", "Pie S", "Pie B"]);
    expect(await paste("Uno fin", "Tres fin")).toEqual(["Pie S", "Pie B"]);
    expect(await paste("Uno fin", "Dos fin")).toEqual(["Pie S", "Pie B", "as before"]);
    expect(await paste("Tres fin", "Tres fin")).toEqual(["Pie A", "Pie B", "Pie S", "as before"]);
  });

  it("brings the parts of what it keeps as it came, and says what could not come", async () => {
    const result = await page().evaluate(async () => {
      const { dl } = window;
      const { core, build: { doc } } = dl;
      const fire = (type: string, data: DataTransfer) =>
        dl.editor.view.dom.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }));
      const line = (...content: object[]) => ({ type: "paragraph", content }) as never;
      const raw = (label: string, xml: string, links: Record<string, string> | null) => ({ type: "rawInline", attrs: { label, xml, text: "", links } });
      const mark = raw("image", '<w:r><w:pict><v:shape id="WordPictureWatermark1"><v:imagedata r:id="rId1"/></v:shape></w:pict></w:r>', { rId1: "word/media/image1.png" });
      const chart = raw("chart", '<w:r><w:drawing><c:chart r:id="rId2"/></w:drawing></w:r>', { rId2: "word/charts/chart1.xml" });
      const broken = raw("ole", '<w:r><w:object><o:OLEObject r:id="rId3"/></w:object></w:r>', null);
      const gone = raw("ole", '<w:r><w:object><o:OLEObject r:id="rId4"/></w:object></w:r>', { rId4: "word/embeddings/gone.bin" });
      const box = { type: "shape", attrs: { width: 9, height: 9, raw: '<w:drawing r:id="rId4"/>', links: { rId4: "word/embeddings/gone.bin" }, textDoc: doc(line(chart, gone)) } };
      const address = raw("drawing", '<w:r><w:drawing><a:hlinkClick r:id="rId5"/></w:drawing></w:r>', { rId5: "external hyperlink https://a.b/" });
      const base = core.createParts();
      const own = Object.values(base.sections)[0];
      dl.open(doc(line({ type: "text", text: "Uno" }, chart, mark, broken, gone, box, address), line({ type: "text", text: "Fin" })), base, { documentId: "a" });
      dl.editor.view.dispatch(dl.editor.state.tr.setNodeAttribute(0, "sectionId", "s"));
      const parts = { ...base, stories: { h1: { kind: "header" as const, doc: doc(line(mark)) } }, sections: { s: { ...own, id: "s", headers: { default: "h1" } }, [own.id]: own } };
      dl.editor.view.dispatch(core.replaceParts(dl.editor.state.tr, parts));
      dl.select(1, dl.editor.state.doc.content.size - 1);
      const data = new DataTransfer();
      fire("copy", data);
      const told: number[] = [];
      dl.open(doc(line({ type: "text", text: "Mio" })), base, {
        documentId: "b", onNotPasted: (count) => told.push(count),
        copyParts: async (ids) => ids.map((id) => (id.includes("gone") ? null : { id: id.replace("1.", "7."), mime: "image/png" })),
      });
      dl.select(2);
      fire("paste", data);
      await new Promise((resolve) => setTimeout(resolve, 50));
      const kept = (node: unknown) => [...JSON.stringify(node).matchAll(/"rId\d":"([^"]*)"/g)].map((match) => match[1]);
      const all = () => kept(dl.editor.state.doc.toJSON());
      const body = all();
      const headers = kept(core.getParts(dl.editor.state).stories);
      const raws = JSON.stringify(dl.editor.state.doc.toJSON()).match(/OLEObject|<w:drawing r:id/g);
      core.run(dl.editor, core.undo);
      const undone = all();
      core.run(dl.editor, core.redo);
      return { body, headers, raws, undone, redone: all(), told };
    });
    const body = ["word/charts/chart7.xml", "word/media/image7.png", "word/charts/chart7.xml", "external hyperlink https://a.b/"];
    expect(result).toEqual({ body, headers: ["word/media/image7.png"], raws: null, undone: [], redone: body, told: [3] });
  });

  /** A document with a comment on "dos tres" and its reply. `from` and `to` are copied, `into` says where it is pasted. */
  const comments = (from: string, to: string, into: "other" | "same" | "note", cut = false) => page().evaluate(({ from, to, into, cut }) => {
    const { dl } = window;
    const { core, build: { doc } } = dl;
    const line = (...content: object[]) => ({ type: "paragraph", content }) as never;
    const said = (id: string) => ({ type: "text", text: id, marks: [{ type: "comment", attrs: { id: "0" } }, { type: "comment", attrs: { id: "1" } }] });
    const base = core.createParts();
    const note = (text: string, style: string | null = null) => doc({ type: "paragraph", attrs: { styleId: style }, content: [{ type: "text", text }] });
    const style = { id: "Aviso", name: "Aviso", type: "paragraph" as const, paragraph: {}, text: { bold: true } };
    const own = {
      ...base, styles: { ...base.styles, styles: { ...base.styles.styles, Aviso: style } },
      comments: {
        0: { id: "0", author: "Ana", initials: "A", date: "2024-05-06T07:08:00Z", resolved: true, doc: note("Pregunta", "Aviso") },
        1: { id: "1", author: "Luis", date: "2024-05-07T07:08:00Z", parentId: "0", resolved: true, doc: note("Respuesta") },
      },
    };
    const fire = (type: string, data: DataTransfer) =>
      dl.editor.view.dom.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }));
    dl.open(doc(line({ type: "text", text: "uno " }, said("dos tres"), { type: "text", text: " cuatro" }), line({ type: "text", text: "Fin" })), own as never, { documentId: "a" });
    dl.select(dl.find(from), dl.find(to, to.length));
    const data = new DataTransfer();
    fire(cut ? "cut" : "copy", data);
    const told: number[] = [];
    const onCommentsNotPasted = (count: number) => void told.push(count);
    if (into !== "same") {
      const mine = { ...base, comments: { 0: { id: "0", author: "Eva", resolved: false, doc: note("Mia") } } };
      dl.open(doc(line({ type: "text", text: "Mio", marks: [{ type: "comment", attrs: { id: "0" } }] }), line({ type: "text", text: "Fin" })), mine as never, { documentId: "b", inStory: into === "note", onCommentsNotPasted });
    }
    dl.select(dl.find("Fin", 3));
    fire("paste", data);
    const parts = core.getParts(dl.editor.state);
    const marked: Record<string, string> = {};
    dl.editor.state.doc.descendants((node) => {
      for (const { type, attrs } of node.marks) if (type.name === "comment") marked[attrs.id] = (marked[attrs.id] ?? "") + node.text;
    });
    const all = Object.fromEntries(Object.values(parts.comments).map(({ id, author, date, parentId, resolved, doc: body }) =>
      [id, [author, date, parentId, resolved, body.content![0].content![0].text, body.content![0].attrs?.styleId ?? null].map((value) => value ?? null)]));
    return { marked, all, told, style: Boolean(parts.styles.styles.Aviso) };
  }, { from, to, into, cut });
  const ASKED = ["Ana", "2024-05-06T07:08:00Z", null, true, "Pregunta", "Aviso"];
  const ANSWERED = (parent: string) => ["Luis", "2024-05-07T07:08:00Z", parent, true, "Respuesta", null];
  const MINE = ["Eva", null, null, false, "Mia", null];

  it("takes a comment to another document with its replies, author, date and state", async () => {
    expect(await comments("uno", "cuatro", "other")).toEqual({
      marked: { 0: "Mio", 1: "dos tres", 2: "dos tres" }, all: { 0: MINE, 1: ASKED, 2: ANSWERED("1") }, told: [], style: true,
    });
  });

  it("leaves a comment behind when only a part of its text is copied, as Word does", async () => {
    expect(await comments("uno", "dos", "other")).toEqual({ marked: { 0: "Mio" }, all: { 0: MINE }, told: [], style: false });
  });

  it("repeats a comment that is copied inside its document, and moves the one that is cut", async () => {
    expect(await comments("uno", "cuatro", "same")).toMatchObject({
      marked: { 0: "dos tres", 1: "dos tres", 2: "dos tres", 3: "dos tres" }, all: { 0: ASKED, 1: ANSWERED("0"), 2: ASKED, 3: ANSWERED("2") },
    });
    expect(await comments("uno", "cuatro", "same", true)).toMatchObject({ marked: { 0: "dos tres", 1: "dos tres" }, all: { 0: ASKED, 1: ANSWERED("0") } });
  });

  it("says that a note or a header cannot have the comments of what is pasted", async () => {
    expect(await comments("uno", "cuatro", "note")).toMatchObject({ marked: { 0: "Mio" }, all: { 0: MINE }, told: [2] });
  });

  it("gives the text of a note the style that has its name in the other document", async () => {
    const result = await page().evaluate(() => {
      const { dl } = window;
      const { core, build: { doc } } = dl;
      const base = core.createParts();
      const named = (id: string) => ({ ...base.styles, styles: { ...base.styles.styles, [id]: { id, name: "Aviso", type: "paragraph" as const, paragraph: {}, text: {} } } });
      const body = (text: string) => doc({ type: "paragraph", content: [{ type: "text", text }, { type: "footnoteRef", attrs: { noteId: "1" } }] } as never);
      const note = doc({ type: "paragraph", attrs: { styleId: "S1" }, content: [{ type: "text", text: "Nota" }] } as never);
      const fire = (type: string, data: DataTransfer) =>
        dl.editor.view.dom.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }));
      dl.open(body("Uno"), { ...base, styles: named("S1"), footnotes: { 1: note } } as never, { documentId: "a" });
      dl.select(1, dl.editor.state.doc.content.size - 1);
      const data = new DataTransfer();
      fire("copy", data);
      dl.open(doc({ type: "paragraph", content: [{ type: "text", text: "Dos" }] } as never), { ...base, styles: named("S9") } as never, { documentId: "b" });
      dl.select(4);
      fire("paste", data);
      const parts = core.getParts(dl.editor.state);
      return Object.values(parts.footnotes)[0].content![0].attrs!.styleId as string;
    });
    expect(result).toBe("S9");
  });

  it("takes what is at both ends of the text with Ctrl+A", async () => {
    await page().evaluate(() => {
      const { dl } = window;
      const cover = { type: "image", attrs: { mediaId: "word/media/a.png", width: 7000000, height: 4000000, anchor: { wrap: "none", hRel: "page", hOffset: 0, vRel: "page", vOffset: 0, behind: true } } };
      const line = (...content: object[]) => ({ type: "paragraph", content }) as never;
      dl.open(dl.build.doc(line(cover, { type: "text", text: "Uno" }), line({ type: "text", text: "Dos" }, cover)));
      dl.select(2);
      dl.editor.view.focus();
    });
    await keys("Control+a");
    const copied = await page().evaluate(() => {
      const data = new DataTransfer();
      window.dl.editor.view.dom.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }));
      return data.getData("application/x-doclight+json").match(/"mediaId"/g)?.length;
    });
    expect(copied).toBe(2);
  });

  it("brings the sections over a whole document that starts with a table", async () => {
    const result = await page().evaluate(async () => {
      const { dl } = window;
      const { core, build: { doc } } = dl;
      const line = (text: string, attrs = {}) => ({ type: "paragraph", attrs, content: [{ type: "text", text }] }) as never;
      const cell = { type: "tableCell", attrs: { width: 9000 }, content: [line("Celda")] };
      const base = core.createParts();
      const own = Object.values(base.sections)[0];
      const parts = { ...base, sections: { s: { ...own, id: "s" }, [own.id]: own } };
      dl.open(doc({ type: "table", attrs: { grid: [9000] }, content: [{ type: "tableRow", content: [cell] }] } as never, line("Uno", { sectionId: "s" }), line("Dos")), parts, { documentId: "a" });
      core.run(dl.editor, core.selectAll);
      const data = new DataTransfer();
      const fire = (type: string) => dl.editor.view.dom.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }));
      fire("copy");
      fire("paste");
      await new Promise((resolve) => setTimeout(resolve, 50));
      const { state } = dl.editor;
      return state.doc.content.content.map((node) => Boolean(node.attrs.sectionId && core.getParts(state).sections[node.attrs.sectionId]));
    });
    expect(result.filter(Boolean)).toHaveLength(1);
    expect(result.length).toBeGreaterThanOrEqual(3);
  });

  it("pastes a whole list in an empty paragraph as a list", async () => {
    await open(doc(p("one", { numbering: { numId: "1", level: 0 } }), p("two", { numbering: { numId: "1", level: 1 } }), p()), true);
    await page().evaluate(() => {
      const { editor } = window.dl;
      const fire = (type: string, data: DataTransfer) =>
        editor.view.dom.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }));
      window.dl.select(1, window.dl.find("two", 3));
      const data = new DataTransfer();
      fire("copy", data);
      window.dl.select(editor.state.doc.content.size - 1);
      fire("paste", data);
    });
    expect(await texts()).toEqual(["one", "two", "one", "two"]);
    const levels = await page().evaluate(() => window.dl.editor.state.doc.children.map((node) => node.attrs.numbering?.level));
    expect(levels).toEqual([0, 1, 0, 1]);
  });

  it("copies and pastes with formatting, lists and tables", async () => {
    await open(doc(p("item", { numbering: { numId: "1", level: 0 } }), { type: "paragraph", content: [{ type: "text", text: "bold", marks: [{ type: "bold", attrs: { on: true } }] }] },
      { type: "table", content: [{ type: "tableRow", content: [cell("a"), cell("b")] }] }, p("end")), true);
    const result = await page().evaluate(() => {
      const { editor } = window.dl;
      const dom = editor.view.dom;
      const fire = (type: string, data: DataTransfer) =>
        dom.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }));
      window.dl.select(1, window.dl.find("end"));
      const data = new DataTransfer();
      fire("copy", data);
      window.dl.select(window.dl.find("end", 3));
      fire("paste", data);
      return { html: data.getData("text/html"), text: data.getData("text/plain"), json: JSON.stringify(editor.getJSON()) };
    });
    expect(result.html).toMatch(/<table/);
    expect(result.html).not.toMatch(/class="s_/);
    expect(result.text).toContain("item");
    expect(result.json.match(/"type":"table"/g)).toHaveLength(2);
    expect(result.json.match(/"type":"bold"/g)).toHaveLength(2);
    expect(await page().locator("[data-num]").count()).toBe(2);
  });
});

describe("paste from Word", () => {
  it("stores the pictures that are only in the RTF, in their size", async () => {
    await open(doc(p("start"), p()));
    const result = await page().evaluate(async () => {
      const added: [string, number][] = [];
      window.dl.open(window.dl.editor.getJSON() as never, undefined, {
        addMedia: async (image) => {
          added.push([image.type, image.size]);
          return { id: `m${added.length}`, mime: image.type };
        },
      });
      const { editor } = window.dl;
      window.dl.select(editor.state.doc.content.size - 1);
      const pict = (kind: string, hex: string) =>
        `{\\*\\shppict{\\pict{\\*\\picprop}\\picwgoal600\\pichgoal300\\${kind}blip\\bliptag1{\\*\\blipuid 00ff}\n${hex}}}{\\nonshppict{\\pict\\wmetafile8\n01020304050607080900}}`;
      const data = new DataTransfer();
      const image = (name: string) => `<img width=40 height=20\nsrc="file:///C:/clip/${name}" alt="x">`;
      data.setData("text/html", `<html><body><p class=MsoNormal>One ${image("a.png")}</p><p class=MsoNormal>${image("b.jpg")} two</p></body></html>`);
      data.setData("text/rtf", `{\\rtf1 ${pict("png", "89504e470d0a1a0a00")} ${pict("jpeg", "ffd8ffe000104a46494600")}}`);
      data.setData("text/plain", "One two");
      editor.view.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      await new Promise((done) => setTimeout(done, 100));
      const images: unknown[] = [];
      editor.state.doc.descendants((node) => {
        if (node.type.name === "image") images.push([node.attrs.mediaId, node.attrs.width, node.attrs.height]);
      });
      return { added, images };
    });
    expect(result.added).toEqual([["image/png", 9], ["image/jpeg", 11]]);
    expect(result.images).toEqual([["m1", 381000, 190500], ["m2", 381000, 190500]]);
  });
});

describe("content controls", () => {
  const marker = (label: string, xml = ""): NodeJson => ({ type: "rawInline", attrs: { label, text: "", xml } });
  const start = marker("wrapStart", "<w:sdt><w:sdtPr><w:text/></w:sdtPr><w:sdtContent/></w:sdt>");
  const form = doc({ type: "paragraph", content: [{ type: "text", text: "Name: " }, start, { type: "text", text: "Ada" }, marker("wrapEnd")] }, p("Next"));
  /** Text with the markers as brackets. */
  const shown = () => page().evaluate(() => {
    const lines: string[] = [];
    window.dl.editor.state.doc.forEach((block) => {
      let line = "";
      block.forEach((node) => (line += node.isText ? node.text : node.attrs.label === "wrapStart" ? "[" : "]"));
      lines.push(line);
    });
    return lines;
  });

  it("keep their markers with the keyboard alone", async () => {
    await open(form);
    await caret("Name", 0);
    await keys("End", "Backspace", "y");
    expect((await shown())[0].replace(/[[\]]/g, "")).toBe("Name: Ady");
    expect((await shown())[0]).toMatch(/^Name: \[Ad.*\]/);
    await keys("End", "Enter", "z", "Backspace", "Backspace");
    expect(await shown()).toEqual([expect.stringMatching(/^Name: \[Ad\]?y\]?$/), "Next"]);
    await caret("Ad", 1);
    await keys("Enter");
    expect(await shown()).toHaveLength(2);
  });

  it("let the arrows through", async () => {
    await open(form);
    await caret("Name", 4);
    await keys("ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight");
    await page().keyboard.type("x");
    const [line] = await shown();
    expect(line.match(/[[\]]/g)).toEqual(["[", "]"]);
    await keys("Control+a", "Delete");
    expect((await shown()).join("")).toBe("");
  });

  it("delete an emoji inside from outside", async () => {
    await open(doc({ type: "paragraph", content: [start, { type: "text", text: "a😀" }, marker("wrapEnd"), { type: "text", text: "b" }] }));
    await caret("b");
    await keys("Backspace");
    expect(await shown()).toEqual(["[a]b"]);
  });

  it("locked ones refuse what the browser does by itself, and say so", async () => {
    const locked = marker("wrapStart", '<w:sdt><w:sdtPr><w:lock w:val="contentLocked"/></w:sdtPr><w:sdtContent/></w:sdt>');
    const body = doc({ type: "paragraph", content: [{ type: "text", text: "Name: " }, locked, { type: "text", text: "Ada😀" }, marker("wrapEnd")] });
    await page().evaluate((body) => window.dl.open(body, undefined, { onLocked: () => window.dl.events.push("locked") }), body);
    await caret("😀", 2);
    await keys("Backspace", "Control+Backspace");
    await caret("Ada", 1);
    await page().keyboard.insertText("é");
    await keys("x", "Control+b");
    expect(await shown()).toEqual(["Name: [Ada😀]"]);
    expect(await page().locator(".ProseMirror p").textContent()).toBe("Name: Ada😀");
    expect(await page().evaluate(() => window.dl.events.length)).toBeGreaterThanOrEqual(4);
    await caret("Name", 0);
    await keys("End", "!");
    expect(await shown()).toEqual(["Name: [Ada😀]!"]);
  });
});

describe("equations", () => {
  const math: NodeJson = { type: "math", attrs: { omml: "<m:oMath><m:r><m:t>x+y=z</m:t></m:r></m:oMath>", display: false } };
  const marker = (label: string, xml = ""): NodeJson => ({ type: "rawInline", attrs: { label, text: "", xml } });
  const openWith = (body: NodeJson, listens = true) => page().evaluate(({ body, listens }) => window.dl.open(body, undefined, listens
    ? { onEditEquation: (equation) => window.dl.events.push(equation), onLocked: () => window.dl.events.push("locked") } : {}), { body, listens });
  const events = () => page().evaluate(() => window.dl.events.splice(0));
  const selected = () => page().evaluate(() => (window.dl.editor.state.selection.toJSON() as { type: string }).type);

  it("open with a double click, or Enter when selected", async () => {
    await openWith(doc({ type: "paragraph", content: [{ type: "text", text: "Let " }, math, { type: "text", text: " be" }] }));
    await page().locator(".dl-math").dblclick();
    expect(await events()).toEqual([{ pos: 5 }]);
    expect(await selected()).toBe("node");
    await keys("Enter");
    expect(await events()).toEqual([{ pos: 5 }]);
    expect(await texts()).toHaveLength(1);
    await caret("Let", 1);
    await keys("Enter");
    expect(await events()).toEqual([]);
    expect(await texts()).toHaveLength(2);
  });

  it("stay closed in a locked control", async () => {
    const locked = marker("wrapStart", '<w:sdt><w:sdtPr><w:lock w:val="contentLocked"/></w:sdtPr><w:sdtContent/></w:sdt>');
    await openWith(doc({ type: "paragraph", content: [{ type: "text", text: "Let " }, locked, math, marker("wrapEnd"), { type: "text", text: " be" }] }));
    await page().locator(".dl-math").dblclick();
    expect(await events()).toEqual(["locked"]);
  });
});
