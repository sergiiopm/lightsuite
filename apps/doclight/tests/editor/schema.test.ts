import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { doclightSchema } from "@/editor/core";
import type { NodeJson } from "@/model/document";
import { doc, p, t, table } from "./helpers";

const schema = doclightSchema();

describe("schema", () => {
  it("has the nodes and marks of the contract", () => {
    expect(Object.keys(schema.nodes).sort()).toEqual([
      "bookmarkEnd", "bookmarkStart", "columnBreak", "doc", "endnoteRef", "field", "footnoteRef", "hardBreak", "image",
      "math", "noBreakHyphen", "pageBreak", "paragraph", "rawBlock", "rawInline", "sdtBlock", "shape", "softHyphen",
      "tab", "table", "tableCell", "tableRow", "text",
    ]);
    expect(Object.keys(schema.marks).sort()).toEqual([
      "bold", "caps", "charStyle", "color", "comment", "deletion", "doubleStrike", "font", "formatChange", "hidden",
      "highlight", "insertion", "italic", "lang", "letterSpacing", "link", "rawRPr", "shading", "size", "smallCaps",
      "strike", "underline", "vertAlign",
    ]);
  });

  // An attribute missing here is dropped without a word when the document is opened, and lost on saving.
  describe("has every attribute of the contract", () => {
    const source = (path: string) => readFileSync(new URL(`../../../../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const attrsOf = (type: string) => Object.keys((schema.nodes[type] ?? schema.marks[type])?.spec.attrs ?? {});

    /** Names of the properties of an interface in document.ts, at its first level. */
    const keysOf = (name: string) => {
      const body = new RegExp(`export interface ${name} \\{\n([\\s\\S]*?)\n\\}`).exec(source("apps/doclight/src/model/document.ts"))![1];
      return [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((match) => match[1]);
    };

    it("in document.ts", () => {
      expect(keysOf("ParagraphProps").length).toBeGreaterThan(10);
      expect(attrsOf("paragraph")).toEqual(expect.arrayContaining(keysOf("ParagraphProps")));
      // These two are only read in styles; in a run they stay in `rawRPr`.
      const marks = keysOf("RunProps").filter((key) => key !== "kern" && key !== "ligatures");
      expect(marks.length).toBeGreaterThan(10);
      expect(Object.keys(schema.marks)).toEqual(expect.arrayContaining(marks));
      for (const mark of ["insertion", "deletion", "formatChange"]) expect(attrsOf(mark)).toEqual(expect.arrayContaining(keysOf("ChangeInfo")));
    });

    it("in ARCHITECTURE.md", () => {
      const nodes = /### Blocks\n([\s\S]*?)### Marks/.exec(source("docs/doclight/ARCHITECTURE.md"))![1];
      const missing: string[] = [];
      let count = 0;
      for (const item of nodes.split(/^- /m).slice(1)) {
        const [, names, list] = /^(.*?)(?:attrs:|\(atoms?\):)([\s\S]*)$/.exec(item.replace(/\n\s*/g, " ")) ?? [];
        if (!list) continue;
        const types = [...names.matchAll(/`(\w+)`/g)].map((match) => match[1]);
        // What is in brackets describes the value. The sentence after the list does too.
        const attrs = [...list.split(". In the attribute")[0].replace(/\([^()]*\)/g, "").matchAll(/`([a-z]\w*)[^`]*`/g)].map((match) => match[1]);
        for (const type of types) {
          for (const name of attrs) {
            count += 1;
            if (!attrsOf(type).includes(name)) missing.push(`${type}.${name}`);
          }
        }
      }
      expect(missing).toEqual([]);
      expect(count).toBeGreaterThan(50);
    });

    it("that the engine sets when reading", () => {
      const known = new Set([...Object.keys(schema.nodes), ...Object.keys(schema.marks)].flatMap(attrsOf));
      const names = [...source("crates/docx/src/read.rs").matchAll(/\.(?:set|with)\("(\w+)"/g)].map((match) => match[1]);
      expect(names).toContain("rawTblGridChange");
      expect(names.filter((name) => !known.has(name))).toEqual([]);
    });

    it("in a document read by the engine", () => {
      const missing = new Set<string>();
      const check = ({ type, attrs = {}, marks = [], content = [] }: NodeJson) => {
        for (const item of [{ type, attrs }, ...marks]) {
          for (const name of Object.keys(item.attrs ?? {})) if (!attrsOf(item.type).includes(name)) missing.add(`${item.type}.${name}`);
        }
        content.forEach(check);
      };
      check(JSON.parse(source("crates/docx/tests/fixtures/51-proposal-en.json")).body);
      expect([...missing]).toEqual([]);
    });
  });

  it("round-trips JSON without losing attributes", () => {
    const json = doc(
      p([t("a", { bold: false, size: 21 }), { type: "field", attrs: { instr: "PAGE", kind: "page" }, content: [t("1")] },
        { type: "image", attrs: { mediaId: "m", width: 9525, height: 9525 } }], { styleId: "Heading1", spaceBefore: 120, keepNext: false }),
      table([["a", "b"]], { grid: [100, 200] }),
      { type: "rawBlock", attrs: { xml: "<w:x/>", label: "x", text: "" } },
      { type: "sdtBlock", attrs: { kind: "toc" }, content: [p("x")] },
    );
    const node = schema.nodeFromJSON(json);
    node.check();
    expect(schema.nodeFromJSON(node.toJSON()).eq(node)).toBe(true);
    expect(node.firstChild!.attrs).toMatchObject({ spaceBefore: 120, keepNext: false, align: null });
  });

  it("lets comments overlap", () => {
    const { comment } = schema.marks;
    const marks = comment.create({ id: "2" }).addToSet([comment.create({ id: "1" })]);
    expect(marks).toHaveLength(2);
  });
});
