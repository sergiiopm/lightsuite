// @vitest-environment node
import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Section } from "@/model/document";
import { createParts } from "@/editor/core/styles/defaults";
import { fillEndnotes, placeEndnotes } from "@/layout/endnotes";
import { installFastDecorations, slowForChild } from "@/layout/fast-decorations";
import { formatPageNumber, pageGeometry, resolveStory, storyVariant } from "@/layout/geometry";
import { groupLines, lineBoxes } from "@/layout/measure";
import { beneathText, endnotesBySection, formatNote, numberNotes, type NoteRef } from "@/layout/note-numbers";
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
  const notes: Record<string, number[]> = { a: [10], b: [10, 20, 30, 40], c: [10, 20] };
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
    expect(next.slices).toEqual([{ id: "b", from: 2, to: 4, height: 20 }]);
  });
  it("never leaves one line of a note alone, so a note of two lines is not cut", () => {
    const room = new NoteRoom(lookup, 5);
    expect(room.add(80, 100, ["c"])).toBe(false);
    expect(room.add(60, 100, ["b"])).toBe(true);
    expect(room.slices).toMatchObject([{ from: 0, to: 2 }]);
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
    sections: [section()], geometries: [geometry], evenAndOdd: false, storyHeight: () => 0, note: () => null, endnote: () => null, sectionNotes: () => [], notesBeneath: () => false, noteSeparator: 10, pageGap: 24,
    snap: (value: number) => value, objects: () => [], reach: () => null,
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
  it("goes on where the page before stopped", () => {
    const lookup = () => ({ lines: [10, 20] });
    const area = { top: 100, limit: 135, separator: 10, alone: false };
    const first = fillEndnotes(["a", "b"], { index: 0, line: 0 }, lookup, area);
    expect(first).toMatchObject({ next: { index: 1, line: 0 }, bottom: 130, placed: { continued: false } });
    expect(fillEndnotes(["a", "b"], first.next!, lookup, area)).toMatchObject({ next: null, placed: { continued: true, slices: [{ id: "b", y: 110 }] } });
    expect(fillEndnotes(["a"], { index: 0, line: 0 }, lookup, { ...area, limit: 110 })).toMatchObject({ placed: null, bottom: 100 });
  });
});

/** All measured in Word 365. */
describe("numbers of notes", () => {
  const refs = (kind: NoteRef["kind"], ...counts: number[]): NoteRef[] =>
    counts.flatMap((count, index) => Array.from({ length: count }, (_, at) => ({ id: `${index}.${at}`, kind, section: index, custom: null })));
  const labels = (list: NoteRef[], sections: Section[], pageOf?: (id: string) => number) => numberNotes(list, sections, pageOf).labels.join(" ");

  it("adds the start of a section to every note before it, also those counted apart", () => {
    const sections = [
      section({ footnotes: { format: "lowerLetter", start: 3 } }), section({ footnotes: { format: "upperRoman", start: 5, restart: "eachSect" } }),
      section(), section({ footnotes: { start: 10 } }),
    ];
    expect(labels(refs("footnote", 3, 3, 3, 2), sections)).toBe("c d e V VI VII 7 8 9 19 20");
  });
  it("starts at one in every page, and sections in the same page go on", () => {
    const sections = [section({ footnotes: { restart: "eachPage", start: 4 } }), section({ footnotes: { restart: "eachPage" } })];
    const pages: Record<string, number> = { "0.0": 0, "0.1": 0, "0.2": 1, "1.0": 1, "1.1": 2 };
    expect(labels(refs("footnote", 3, 2), sections, (id) => pages[id])).toBe("1 2 1 2 1");
    expect(numberNotes(refs("footnote", 1), sections).byPage).toBe(true);
  });
  it("gives no number to a note with its own mark", () => {
    const list = refs("endnote", 3);
    list[1].custom = "*";
    expect(labels(list, [section()])).toBe("i * ii");
  });
  it("repeats the symbols after the fourth", () => {
    expect([1, 2, 3, 4, 5, 9].map((value) => formatNote(value, "chicago"))).toEqual(["*", "†", "‡", "§", "**", "***"]);
  });
  it("puts endnotes after their section, unless it leaves them to the next", () => {
    const list = refs("endnote", 1, 1, 1);
    const sections = [section({ raw: "<w:noEndnote/>" }), section(), section()];
    expect(endnotesBySection(list, sections, true)).toEqual([[], ["0.0", "1.0"], ["2.0"]]);
    expect(endnotesBySection(list, sections, false)).toEqual([[], [], ["0.0", "1.0", "2.0"]]);
  });
  it("reads footnotes under the text from the section", () => {
    expect(beneathText(section({ raw: '<w:footnotePr><w:pos w:val="beneathText"/></w:footnotePr>' }))).toBe(true);
    expect(beneathText(section({ raw: '<w:footnotePr/><w:endnotePr><w:pos w:val="beneathText"/></w:endnotePr>' }))).toBe(false);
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
