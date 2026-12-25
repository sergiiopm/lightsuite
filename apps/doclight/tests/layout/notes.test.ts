// @vitest-environment node
/** Numbers and places of notes on screen. The rules come from PDFs made by Word 365. */
import { describe, expect, it } from "vitest";
import type { DocumentParts, NodeJson, Section } from "@/model/document";
import { browserSuite } from "./suite";

const { page, drift, frame } = browserSuite();

interface Part extends Partial<Section> { lines: number; every: number; mark?: Record<number, string> }

/** Sections of numbered lines, with a note in one of every so many. */
const open = (kind: "footnote" | "endnote", parts: Part[], settings: Partial<DocumentParts["settings"]> = {}) =>
  page().evaluate(async ({ kind, parts: list, settings }) => {
    const { content } = harness;
    const parts = content.plainParts();
    parts.settings = { ...parts.settings, ...settings };
    const notes: Record<string, NodeJson> = {};
    const body: NodeJson[] = [];
    parts.sections = {};
    list.forEach(({ lines, every, mark = {}, ...section }, index) => {
      const id = index === list.length - 1 ? "final" : `s${index}`;
      parts.sections[id] = content.section(id, section);
      let count = 0;
      for (let line = 0; line < lines; line += 1) {
        const inline = [content.text(`S${index} ${line}`)];
        if (line % every === 0) {
          const noteId = String(Object.keys(notes).length + 1);
          notes[noteId] = content.doc(content.p(`Note ${noteId}`));
          inline.push({ type: `${kind}Ref`, attrs: { noteId, customMark: mark[count] ?? null } });
          count += 1;
        }
        body.push(content.p(inline, line === lines - 1 && id !== "final" ? { sectionId: id } : {}));
      }
    });
    parts[kind === "footnote" ? "footnotes" : "endnotes"] = notes;
    await harness.open(content.doc(...body), parts);
    harness.layout.flush();
  }, { kind, parts, settings });

/** Marks in the text and in the notes of each page, as they are printed. */
const marks = () => page().evaluate(() => {
  const root = harness.layout.buildPrint();
  document.body.append(root);
  root.style.cssText = "position:absolute;left:0;top:0;visibility:visible";
  const found = [...root.querySelectorAll(".dl-print-page")].map((sheet) => {
    const box = sheet.getBoundingClientRect();
    const inside = (element: Element) => {
      const { top, bottom } = element.getBoundingClientRect();
      return top >= box.top && bottom <= box.bottom;
    };
    const text = [...sheet.querySelectorAll(".ProseMirror .dl-note-ref")].filter(inside)
      .map((ref) => getComputedStyle(ref, "::before").content.replace(/"/g, ""));
    const notes = [...sheet.querySelectorAll(".dl-note-slice")].map((note) => note.textContent!.replace(/\s*Note.*/, "").trim());
    return [text.join(" "), notes.join(" ")];
  });
  root.remove();
  return found;
});

/** The layout after an edit is the one of a document just opened. */
const settled = () => page().evaluate(() => {
  const { layout } = harness;
  layout.flush();
  const quick = JSON.stringify(layout.signature());
  layout.invalidate();
  layout.flush();
  return quick === JSON.stringify(layout.signature());
});

describe("numbers", () => {
  it("starts again in each page and follows the text when it moves", async () => {
    await open("footnote", [{ lines: 100, every: 12, footnotes: { restart: "eachPage" }, mark: { 1: "*" } }]);
    const before = await marks();
    expect(before.length).toBeGreaterThan(2);
    for (const [text, notes] of before) expect(notes).toBe(text);
    expect(before[0][0]).toMatch(/^1 \* 2/);
    expect(before[1][0]).toMatch(/^1 2/);
    await page().evaluate(() => {
      const { view, content } = harness;
      view.dispatch(view.state.tr.insert(0, content.lines(20, "New").map((line) => view.state.schema.nodeFromJSON(line))));
    });
    expect(await settled()).toBe(true);
    const after = await marks();
    for (const [text, notes] of after) expect(notes).toBe(text);
    expect(after[1][0]).toMatch(/^1( |$)/);
    expect(after).not.toEqual(before);
    expect(await drift()).toBeLessThan(0.4);
  });

  it("counts by section, and ignores the numbering of the settings as Word does", async () => {
    await open("footnote", [
      { lines: 4, every: 2 }, { lines: 4, every: 2, footnotes: { restart: "eachSect", format: "upperRoman", start: 5 } }, { lines: 4, every: 2 },
    ], { footnotes: { format: "lowerLetter", start: 8 } });
    expect(await marks()).toEqual([["1 2", "1 2"], ["V VI", "V VI"], ["5 6", "5 6"]]);
  });
});

describe("endnotes of each section", () => {
  const atSections = { endnotes: { position: "sectEnd" as const } };

  it("go under their text, and a continuous section goes on below", async () => {
    await open("endnote", [{ lines: 6, every: 3 }, { lines: 6, every: 3, type: "continuous" }, { lines: 3, every: 3 }], atSections);
    expect(await marks()).toEqual([["i ii iii iv", "i ii iii iv"], ["v", "v"]]);
    await frame();
    const tops = await page().evaluate(() => {
      const at = (element: Element) => element.getBoundingClientRect().top;
      const text = [...harness.view.dom.querySelectorAll("p")];
      return [at(text[5]), ...[...document.querySelectorAll('.dl-over .dl-page[data-page="1"] .dl-note-slice')].slice(0, 2).map(at), at(text[6])];
    });
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    expect(new Set(tops).size).toBe(4);
    expect(await drift()).toBeLessThan(0.4);
  });

  it("take pages of their own before the next section, and leave them when the notes go", async () => {
    await open("endnote", [{ lines: 90, every: 1 }, { lines: 3, every: 3 }], atSections);
    const before = await marks();
    const notes = before.map(([, list]) => list.split(" ").filter(Boolean).length);
    expect(notes.reduce((sum, count) => sum + count)).toBe(91);
    expect(before.at(-1)).toEqual(["xci", "xci"]);
    expect(before.some(([text, list]) => !text && list)).toBe(true);
    await page().evaluate(() => {
      const { view } = harness;
      const refs: number[] = [];
      view.state.doc.descendants((node, pos) => { if (node.type.name === "endnoteRef") refs.push(pos); });
      const { tr } = view.state;
      for (const pos of refs.slice(1, -1).reverse()) tr.delete(pos, pos + 1);
      view.dispatch(tr);
    });
    expect(await settled()).toBe(true);
    const after = await marks();
    expect(after.length).toBeLessThan(before.length);
    expect(after.at(-1)).toEqual(["ii", "ii"]);
    expect(await drift()).toBeLessThan(0.4);
  });

  it("follow a change of the settings, and the height of a note that is edited", async () => {
    await open("endnote", [{ lines: 3, every: 3 }, { lines: 3, every: 3, type: "continuous" }, { lines: 3, every: 3 }], atSections);
    expect(await marks()).toEqual([["i ii", "i ii"], ["iii", "iii"]]);
    await page().evaluate(() => {
      const { view, core, content } = harness;
      view.dispatch(core.setPart(view.state, view.state.tr, ["endnotes", "1"], content.doc(...content.lines(60, "Note"))));
    });
    expect(await settled()).toBe(true);
    expect((await marks()).length).toBe(3);
    await page().evaluate(() => {
      const { view, core } = harness;
      view.dispatch(core.setPart(view.state, view.state.tr, ["settings", "endnotes"], { position: "docEnd" }));
    });
    expect(await settled()).toBe(true);
    const [first, second] = await marks();
    expect(first).toEqual(["i ii", ""]);
    expect(second[0]).toBe("iii");
    expect(await drift()).toBeLessThan(0.4);
  });
});

describe("a note that is being written", () => {
  it.each(["from a file", "new", "with its own mark"])("keeps its number, %s, and it is not text", async (origin) => {
    await open("footnote", [{ lines: 9, every: 4, mark: origin === "with its own mark" ? { 1: "*" } : {} }]);
    const found = await page().evaluate(async (origin) => {
      const { core, content, layout, editor } = harness;
      const text = content.text("The text of the note");
      const own = { type: "rawInline", attrs: { label: "noteNumber", text: "", xml: "<w:r><w:footnoteRef/></w:r>" }, marks: [{ type: "charStyle", attrs: { styleId: "FootnoteReference" } }] };
      const inline = origin === "new" ? [text] : origin === "from a file" ? [own, text] : [content.text("*"), text];
      core.run(editor, core.setStory("footnotes", "2", content.doc(content.p(inline))));
      layout.flush();
      const place = (root: Element) => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, (node) =>
          node.parentElement!.closest(".dl-note-num") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT);
        const range = document.createRange();
        range.selectNode(walker.nextNode()!);
        const { left, top } = range.getBoundingClientRect();
        return [left, top];
      };
      const before = place(document.querySelector('.dl-note-slice[data-note="2"]')!);
      const host = layout.beginNoteEdit("footnote", "2")!;
      const { extensions, ...rest } = core.createDoclightEditorOptions(core.getParts(harness.view.state).footnotes["2"], { parts: core.getParts(harness.view.state) });
      const Editor = editor.constructor as new (options: object) => typeof editor;
      const inner = new Editor({ element: host, ...rest, extensions });
      const drawn = [...host.querySelectorAll("*")].map((element) => getComputedStyle(element, "::before").content).filter((value) => /^"/.test(value));
      const result = { moved: place(host).map((value, index) => value - before[index]), drawn, text: inner.state.doc.textContent };
      inner.destroy();
      layout.endNoteEdit();
      return result;
    }, origin);
    expect(found.drawn).toEqual(origin === "with its own mark" ? [] : ['"2"']);
    expect(found.text).toBe(origin === "with its own mark" ? "*The text of the note" : "The text of the note");
    for (const by of found.moved) expect(Math.abs(by)).toBeLessThan(0.6);
  });
});
