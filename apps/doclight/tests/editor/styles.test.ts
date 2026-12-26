import { describe, expect, it } from "vitest";
import { blocksToMarkdown, createParts, documentCss, findToc, getFormatting, getOutline, getResolver, insertToc, modifyStyle, setAt, setRun, toggleRun } from "@/editor/core";
import { paragraphCss } from "@/editor/core/styles/declarations";
import type { DocumentParts, Style } from "@/model/document";
import { Harness, doc, p, t } from "./helpers";

function parts(...styles: Style[]): DocumentParts {
  return styles.reduce((all, style) => setAt(all, ["styles", "styles", style.id], style), createParts());
}
const attrs = (values: Record<string, unknown> = {}) => ({ styleId: null, numbering: null, ...values });

describe("style resolution", () => {
  it("applies defaults, basedOn chain, then direct formatting", () => {
    const resolver = getResolver(parts(
      { id: "A", name: "A", type: "paragraph", basedOn: "Normal", run: { size: 30, color: "FF0000" }, paragraph: { spaceBefore: 100 } },
      { id: "B", name: "B", type: "paragraph", basedOn: "A", run: { color: "00FF00" }, paragraph: { spaceAfter: 5 } },
    ));
    expect(resolver.resolveRun(attrs({ styleId: "B" }), { italic: true })).toMatchObject({ font: "Calibri", size: 30, color: "00FF00", italic: true });
    expect(resolver.resolveParagraph(attrs({ styleId: "B", align: "center" }))).toMatchObject({ spaceBefore: 100, spaceAfter: 5, align: "center" });
  });

  it("uses Word's own font and size when the file names none, without adding them to it", () => {
    const own = setAt(createParts(), ["styles", "defaults", "run"], {});
    expect(getResolver(own).resolveRun(attrs(), {})).toMatchObject({ font: "Times New Roman", size: 20 });
    expect(getResolver(own).resolveRun(attrs({ styleId: "Heading1" }), {})).toMatchObject({ font: "Calibri Light", size: 32 });
    expect(documentCss(own)).toMatch(/^\.dl-doc,[^}]*font-family:"Times New Roman",serif;[^}]*font-size:10pt/);
    expect(own.styles.defaults.run).toEqual({});
    const editor = new Harness(doc(p("text")), own);
    expect(getFormatting(editor.state).run).toMatchObject({ font: "Times New Roman", size: 20 });
  });

  it("takes the levels of the outline as Word does", () => {
    const sheet = parts(
      { id: "Heading1", name: "Heading 1", type: "paragraph", paragraph: { outlineLevel: 0 } },
      { id: "Heading4", name: "Capitulo", type: "paragraph" },
      { id: "Same", name: "Mi titulo", type: "paragraph", basedOn: "Heading1" },
      { id: "Body", name: "Nueve", type: "paragraph", basedOn: "Heading1", paragraph: { outlineLevel: 9 } },
      { id: "OfBody", name: "De nueve", type: "paragraph", basedOn: "Body" },
    );
    const content = [
      p("built in", { styleId: "Heading1" }), p("built in, with 9", { styleId: "Heading1", outlineLevel: 9 }), p("built in, with 3", { styleId: "Heading1", outlineLevel: 3 }),
      p("id only", { styleId: "Heading4" }), p("based", { styleId: "Same" }), p("based, with 9", { styleId: "Same", outlineLevel: 9 }),
      p("based, with 2", { styleId: "Same", outlineLevel: 2 }), p("body", { styleId: "Body" }), p("of body", { styleId: "OfBody" }), p("end"),
    ];
    const editor = new Harness(doc(...content), sheet);
    const found = [["built in", 0], ["built in, with 9", 0], ["built in, with 3", 0], ["based", 0], ["based, with 2", 2]];
    expect(getOutline(editor.state).map(({ text, level }) => [text, level])).toEqual(found);
    expect(blocksToMarkdown(content, sheet).split("\n").filter((line) => line.startsWith("#")))
      .toEqual(found.map(([text, level]) => `${"#".repeat(Number(level) + 1)} ${text}`));
    editor.cursor("end").run(insertToc({ pageOf: () => 1 }));
    expect(findToc(editor.state.doc)).not.toBeNull();
    expect(getOutline(editor.state)).toHaveLength(5);
  });

  it("survives a basedOn loop and unknown styles", () => {
    const resolver = getResolver(parts(
      { id: "A", name: "A", type: "paragraph", basedOn: "B", run: { bold: true } },
      { id: "B", name: "B", type: "paragraph", basedOn: "A" },
    ));
    expect(resolver.resolveRun(attrs({ styleId: "A" }), {}).bold).toBe(true);
    expect(resolver.resolveRun(attrs({ styleId: "Nope" }), {}).size).toBe(22);
  });

  it("puts the table style between the defaults and the paragraph style", () => {
    const resolver = getResolver(parts(
      { id: "T", name: "T", type: "table", run: { color: "111111", size: 18 }, table: { regions: { firstRow: { run: { bold: true, color: "FFFFFF" } } } } },
      { id: "P", name: "P", type: "paragraph", run: { size: 40 } },
    ));
    const table = { styleId: "T", regions: ["firstRow"] as const };
    expect(resolver.resolveRun(attrs({ styleId: "P" }), {}, null, table)).toMatchObject({ bold: true, color: "FFFFFF", size: 40 });
    expect(resolver.resolveRun(attrs(), {}, null, { styleId: "T", regions: [] })).toMatchObject({ color: "111111", size: 18 });
  });

  it("cancels a toggle set by two style levels, and direct formatting always wins", () => {
    const resolver = getResolver(parts({ id: "H", name: "H", type: "paragraph", run: { bold: true } }));
    expect(resolver.resolveRun(attrs({ styleId: "H" }), {}, "Strong").bold).toBe(false);
    expect(resolver.resolveRun(attrs({ styleId: "H" }), { bold: true }, "Strong").bold).toBe(true);
    expect(resolver.resolveRun(attrs({ styleId: "H" }), { bold: false }).bold).toBe(false);
  });

  it("takes indents from the list, unless the style that names the list sets its own", () => {
    let all = parts(
      { id: "L", name: "L", type: "paragraph", paragraph: { numbering: { numId: "1", level: 0 } } },
      { id: "M", name: "M", type: "paragraph", paragraph: { numbering: { numId: "1", level: 0 }, indentLeft: 50 } },
      { id: "I", name: "I", type: "paragraph", paragraph: { indentLeft: 99 } },
    );
    all = setAt(all, ["numbering", "lists", "1"], {
      abstractId: "1", levels: [{ format: "decimal", text: "%1", start: 1, suffix: "tab", align: "left", paragraph: { indentLeft: 720, firstLine: -360 } }],
    });
    const resolver = getResolver(all);
    expect(resolver.resolveParagraph(attrs({ styleId: "L" })).indentLeft).toBe(720);
    expect(resolver.resolveParagraph(attrs({ styleId: "M" }))).toMatchObject({ indentLeft: 50, firstLine: -360 });
    expect(resolver.resolveParagraph(attrs({ styleId: "I", numbering: { numId: "1", level: 0 } })).indentLeft).toBe(720);
    const removed = resolver.resolveParagraph(attrs({ styleId: "L", numbering: { numId: "0", level: 0 } }));
    expect(removed.indentLeft).toBeUndefined();
    expect(removed.numbering).toBeNull();
  });

  it("merges tabs by position and borders by side", () => {
    const resolver = getResolver(parts({
      id: "T", name: "T", type: "paragraph",
      paragraph: { tabs: [{ pos: 100, align: "left" }, { pos: 200, align: "right" }], borders: { top: { style: "single", size: 4, color: "auto" } } },
    }));
    const props = resolver.resolveParagraph(attrs({
      styleId: "T", tabs: [{ pos: 100, align: "clear" }, { pos: 150, align: "center" }], borders: { bottom: { style: "double", size: 8, color: "FF0000" } },
    }));
    expect(props.tabs?.map((tab) => tab.pos)).toEqual([150, 200]);
    expect(Object.keys(props.borders!)).toEqual(["top", "bottom"]);
  });
});

describe("generated stylesheet", () => {
  it("expresses line rules with one formula", () => {
    expect(paragraphCss({ line: { value: 360, rule: "auto" } })).toBe("--dl-lm:1.5;--dl-lf:0pt;");
    expect(paragraphCss({ line: { value: 280, rule: "exact" } })).toBe("--dl-lm:0;--dl-lf:14pt;");
    expect(paragraphCss({ line: { value: 280, rule: "atLeast" } })).toBe("--dl-lm:1;--dl-lf:14pt;");
  });

  it("never lets document values break out of the stylesheet", () => {
    const css = documentCss(parts({ id: 'x"}*{', name: "x", type: "paragraph", run: { font: 'A"}body{display:none', color: "red;}" } }));
    expect(css).not.toContain("body{");
    expect(css).not.toContain("red;}");
  });

  it("does not touch the document when a style changes", () => {
    const editor = new Harness(doc(p("one", { styleId: "Heading1" }), p("two")));
    const before = editor.state.doc;
    editor.undoable(() => editor.run(modifyStyle("Heading1", { run: { color: "FF00FF", italic: null } })));
    expect(editor.state.doc).toBe(before);
    expect(editor.parts.styles.styles.Heading1).toMatchObject({ dirty: true, run: { color: "FF00FF", font: "Calibri Light" } });
    expect(documentCss(editor.parts)).toContain("#FF00FF");
  });
});

describe("toggles", () => {
  it("stores on:false only where the style is bold", () => {
    const editor = new Harness(doc(p("title", { styleId: "H" }), p("body")), parts({ id: "H", name: "H", type: "paragraph", run: { bold: true } }));
    editor.select("title");
    expect(getFormatting(editor.state).run.bold).toBe(true);
    editor.run(toggleRun("bold"));
    expect(editor.paragraph(0).firstChild!.marks[0].attrs).toEqual({ on: false });
    editor.run(toggleRun("bold"));
    expect(editor.paragraph(0).firstChild!.marks).toHaveLength(0);
    editor.select("body").run(toggleRun("bold"));
    expect(editor.paragraph(1).firstChild!.marks[0].attrs).toEqual({ on: true });
    editor.run(toggleRun("bold"));
    expect(editor.paragraph(1).firstChild!.marks).toHaveLength(0);
  });

  it("reports mixed values", () => {
    const editor = new Harness(doc(p([t("a", { bold: true, size: 20 }), t("b", { size: 40 })]), p("c", { align: "center" })));
    editor.select("ab", "c");
    const formatting = getFormatting(editor.state);
    expect([...formatting.mixedRun].sort()).toEqual(["bold", "size"]);
    expect([...formatting.mixedParagraph]).toEqual(["align"]);
    editor.run(setRun({ size: 24 }));
    expect(getFormatting(editor.state).mixedRun.has("size")).toBe(false);
    expect(getFormatting(editor.state).run.size).toBe(24);
  });
});
