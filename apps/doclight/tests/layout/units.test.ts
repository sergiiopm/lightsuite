// @vitest-environment node
import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Section } from "@/model/document";
import { createParts } from "@/editor/core/styles/defaults";
import { placeEndnotes } from "@/layout/endnotes";
import { installFastDecorations, slowForChild } from "@/layout/fast-decorations";
import { formatPageNumber, pageGeometry, resolveStory, storyVariant } from "@/layout/geometry";
import { groupLines, lineBoxes } from "@/layout/measure";
import { NoteRoom } from "@/layout/notes";
import type { LayoutEnv, PageLayout } from "@/layout/paginate";
import { spaceCss } from "@/layout/spaces";
import { Node } from "@tiptap/core";

const section = (overrides: Partial<Section> = {}): Section => ({ ...createParts().sections.final, ...overrides });

describe("page geometry", () => {
  it("counts the gutter as margin and shares the width between columns", () => {
    const base = section();
    const { left, contentWidth, columns } = pageGeometry({
      ...base, page: { width: 12240, height: 15840, orientation: "portrait" },
      margins: { ...base.margins, left: 1440, right: 1440, gutter: 720 }, columns: { count: 2, space: 720, separator: false },
    });
    expect([left, contentWidth, columns.width]).toEqual([144, 576, 264]);
  });
  it("marks negative margins as fixed", () => {
    const base = section();
    expect(pageGeometry({ ...base, margins: { ...base.margins, top: -1440 } })).toMatchObject({ top: 96, fixedTop: true, fixedBottom: false });
  });
  it("chooses the header by page and looks for it in earlier sections", () => {
    const list = [section({ headers: { default: "a", even: "b" } }), section({ headers: { default: "c" }, titlePage: true })];
    expect(resolveStory(list, 1, "header", "default")).toBe("c");
    expect(resolveStory(list, 1, "header", "even")).toBe("b");
    expect(resolveStory(list, 1, "header", "first")).toBeNull();
    expect([storyVariant(list[1], 1, 2, true), storyVariant(list[1], 2, 2, true), storyVariant(list[1], 2, 2, false)]).toEqual(["first", "even", "default"]);
  });
  it.each([
    [4, "lowerRoman", "iv"], [1999, "upperRoman", "MCMXCIX"], [3, "upperLetter", "C"], [28, "lowerLetter", "bb"], [7, "decimal", "7"], [7, undefined, "7"],
  ])("writes page %i as %s", (value, format, expected) => expect(formatPageNumber(value, format)).toBe(expected));
});

describe("lines", () => {
  it("joins the pieces of a line, whatever their height", () => {
    const lines = groupLines([{ top: 0, bottom: 16 }, { top: -3, bottom: 8 }, { top: 2, bottom: 2.2 }, { top: 18, bottom: 34 }]);
    expect(lines.map(({ top, bottom }) => [top, bottom])).toEqual([[-3, 16], [18, 34]]);
  });
  it("uses the ideal height for equal lines and what it sees for the rest", () => {
    const text = [{ top: 1, bottom: 15, first: 1 }, { top: 18.9, bottom: 32.9, first: 18.9 }];
    expect(lineBoxes(text, 35.8, 0, 0, 17.9).map((line) => line.fitBottom)).toEqual([17.9, 35.8]);
    expect(lineBoxes(text, 60, 0, 0, 17.9).map((line) => line.bottom)).toEqual([16.95, 60]);
  });
});

describe("room for footnotes", () => {
  const notes: Record<string, number[]> = { a: [10], b: [10, 20, 30], c: [10, 20] };
  const lookup = (id: string) => ({ lines: notes[id] });

  it("takes the separator once", () => {
    const room = new NoteRoom(lookup, 5);
    expect(room.add(10, 100, ["a"])).toBe(true);
    expect(room.add(20, 100, ["c"])).toBe(true);
    expect(room.height).toBe(35);
  });
  it("cuts a note that does not fit and gives the rest to the next page", () => {
    const room = new NoteRoom(lookup, 5);
    expect(room.add(70, 100, ["b"])).toBe(true);
    expect(room.slices).toEqual([{ id: "b", from: 0, to: 2, height: 20 }]);
    expect(room.carry).toMatchObject([{ id: "b", from: 2 }]);
    const next = new NoteRoom(lookup, 5);
    next.resume(room.carry, 100, 20);
    expect(next.slices).toEqual([{ id: "b", from: 2, to: 3, height: 10 }]);
  });
  it("refuses a line without room for its note and stays as it was", () => {
    const room = new NoteRoom(lookup, 5);
    room.add(10, 100, ["a"]);
    expect(room.add(80, 100, ["b"])).toBe(false);
    expect(room.height).toBe(15);
  });
  it("only cuts the last note of a line", () => {
    const room = new NoteRoom(lookup, 5);
    expect(room.add(75, 100, ["b", "a"])).toBe(false);
  });
});

describe("endnotes", () => {
  const geometry = pageGeometry(section());
  const env = {
    sections: [section()], geometries: [geometry], evenAndOdd: false, storyHeight: () => 0, note: () => null, noteSeparator: 10, pageGap: 24,
    snap: (value: number) => value,
  } satisfies LayoutEnv;
  const last = (bottom: number) => ({
    start: { number: 3, sectionPage: 3 }, section: 0, number: 3, geometry, bodyTop: 100, bodyBottom: 200, regions: [{ bottom }],
    placed: [{ bottom }], breaks: [], notes: [], endnotes: null, x: 0,
  }) as unknown as PageLayout;

  it("never leaves one line of a note alone", () => {
    const pages = [last(150)];
    placeEndnotes(pages, ["a"], () => ({ lines: [10, 20, 30, 40, 50] }), 10, 0, env);
    expect(pages.map((page) => page.endnotes!.slices.map(({ from, to }) => [from, to]))).toEqual([[[0, 3]], [[3, 5]]]);
    expect(pages[1]).toMatchObject({ tail: true, number: 4 });
  });
});

describe("spaces", () => {
  it("follows the alignment that a style inherits", () => {
    const parts = createParts();
    parts.styles.styles.Base = { id: "Base", name: "Base", type: "paragraph", paragraph: { align: "justify" } };
    parts.styles.styles.Child = { id: "Child", name: "Child", type: "paragraph", basedOn: "Base" };
    expect(spaceCss(parts, "x", () => 0.28)).toMatch(/s_Child\{--dl-sq:-0\.0687em;--dl-sl:0\.0013em;--dl-ws:var\(--dl-sq\);font-kerning:normal;font-variant-ligatures:common-ligatures\}/);
    parts.styles.styles.Base.run = { kern: 28, size: 24, ligatures: false };
    expect(spaceCss(parts, "x")).toMatch(/s_Child\{[^}]*font-kerning:none;font-variant-ligatures:none\}/);
  });
});

describe("fast decorations", () => {
  it("give every block the same as the original", () => {
    const schema = getSchema([
      Node.create({ name: "doc", topNode: true, content: "block+" }),
      Node.create({ name: "paragraph", group: "block", content: "text*" }),
      Node.create({ name: "box", group: "block", content: "block+" }),
      Node.create({ name: "text" }),
    ]);
    installFastDecorations();
    const original = slowForChild()!;
    const fast = (DecorationSet.prototype as unknown as { forChild: typeof original }).forChild;
    expect(fast).not.toBe(original);
    const paragraph = (index: number) => ({ type: "paragraph", content: [{ type: "text", text: `Text ${index}` }] });
    const doc = schema.nodeFromJSON({ type: "doc", content: Array.from({ length: 80 }, (_, index) =>
      (index % 9 ? paragraph(index) : { type: "box", content: [paragraph(index), paragraph(index)] })) });
    const marks = (extra: Decoration[] = []) => {
      const found = [...extra];
      doc.descendants((node, pos) => {
        if (node.type.name === "paragraph" && pos % 3) found.push(Decoration.inline(pos + 1, pos + 3, { class: "a" }));
        if (pos % 5 === 0 && !node.isText) found.push(Decoration.node(pos, pos + node.nodeSize, { class: "b" }));
      });
      return DecorationSet.create(doc, found);
    };
    // An empty set or a group of sets, which has no `find`.
    const describeSet = (set: DecorationSet) => ("find" in set ? set.find().map(({ from, to }) => [from, to]) : []);
    for (const set of [marks(), marks([Decoration.inline(4, 300, { class: "long" })]), marks([Decoration.widget(9, () => null as never)])]) {
      doc.forEach((node, offset) => {
        expect(describeSet(fast.call(set, offset, node))).toEqual(describeSet(original.call(set, offset, node)));
      });
    }
  });
});
