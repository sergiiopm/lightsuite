/**
 * What the dialogs do when they are accepted, for page.ts: the same functions with the same
 * arguments. Each returns `expect`, which Word is asked about afterwards (wordqa/features.py).
 */
import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import * as core from "@/editor/core";
import { presetLevels, saveList } from "@/features/format/lists";
import { editParagraph, editRun, freeId, isBuiltIn, saveStyles, settleIds, type Draft } from "@/features/format/styles";
import { cropAttrs } from "@/features/insert/crop";
import { documentLanguage, pagesOf, updateAllFields, writeToc } from "@/features/insert/fields";
import { getTargets, insertReference, type Show, type Target } from "@/features/insert/references";
import { borderCommands, onWholeTable } from "@/features/insert/table";
import { lookup, mergeText } from "@/features/merge/data";
import { mergeAll, mergeFields, mergeOne, type Letter } from "@/features/merge/merge";
import { applySetup, turn } from "@/features/page/setup";
import type { Border, NodeJson } from "@/model/document";
import { at, cursor, paragraphs, places, table, type Did } from "./edits";

type Feature = (editor: Editor) => Did | Promise<Did>;
const LINE: Border = { style: "double", size: 12, color: "C02020" };
const end = ({ node, pos }: { node: { content: { size: number } }; pos: number }) => pos + 1 + node.content.size;

export const FEATURES: Record<string, Feature> = {
  toc: async (editor) => {
    if (core.getOutline(editor.state).length < 2) return null;
    cursor(editor, 1);
    return (await writeToc(editor, { levels: 2, title: "Contents" })) ? { expect: { tables: 1 } } : null;
  },
  captions: async (editor) => {
    const place = at(paragraphs(editor), 0.5);
    if (!place) return null;
    const expect: string[] = [];
    cursor(editor, end(place));
    core.run(editor, core.insertCaption("Figure", "A new figure", "below"));
    cursor(editor, place.pos + 1);
    core.run(editor, core.insertCaption("Figure", "One before it", "above"));
    expect.push("One before it", "A new figure");
    const grid = table(editor);
    if (grid) {
      cursor(editor, grid.cell(0, 0) + 2);
      core.run(editor, core.insertCaption("Table", "A new table", "above"));
      expect.push("A new table");
    }
    await updateAllFields(editor);
    return { expect: { captions: expect } };
  },
  references: async (editor) => {
    const list = paragraphs(editor);
    const [first, last] = [at(list, 0), at(list, 1)];
    if (!first || first === last) return null;
    editor.commands.setTextSelection({ from: first.pos + 1, to: first.pos + 6 });
    core.run(editor, core.insertBookmark("QaMark"));
    cursor(editor, end(at(paragraphs(editor), 0.5)));
    core.run(editor, core.insertCaption("Figure", "A new figure", "below"));
    const add = (find: (target: Target) => boolean, ...shows: Show[]) => {
      for (const show of shows) {
        const target = getTargets(editor.state).find(find);
        if (!target) return;
        cursor(editor, end(at(paragraphs(editor), 1)));
        editor.commands.insertContent(" ");
        core.run(editor, insertReference(target, show, true, pagesOf(editor)));
      }
    };
    add((target) => target.name === "QaMark", "text", "page", "relative");
    add((target) => target.kind === "heading", "text", "page");
    add((target) => target.kind === "heading" && target.numbered, "number");
    add((target) => target.kind === "numbered", "number");
    add((target) => target.kind === "caption", "label", "text");
    await updateAllFields(editor);
    return { expect: { bookmark: "QaMark" } };
  },

  /** What is written in the language of the text: a date, which Word writes too, and a merged amount. */
  language: async (editor) => {
    const place = at(paragraphs(editor), 0.5);
    if (!place) return null;
    cursor(editor, end(place));
    core.run(editor, core.insertField('DATE \\@ "dddd, d MMMM yyyy"', "date", "?"));
    await updateAllFields(editor);
    const language = documentLanguage(editor.state);
    const amount = mergeText('MERGEFIELD Amount \\# "#,##0.00"', () => "12345.5", language);
    return { expect: { language, amount } };
  },

  "setup-all": (editor) => {
    const margins = { top: 1000, right: 1100, bottom: 1200, left: 1300 };
    const page = { width: 15840, height: 12240, orientation: "landscape" as const };
    if (!core.run(editor, applySetup({ page, margins, columns: { count: 2, space: 500, separator: true } }, "all"))) return null;
    return { expect: { sections: "all", page, margins, columns: { count: 2, space: 500, separator: true } } };
  },
  "setup-onward": (editor) => {
    const place = at(paragraphs(editor), 0.5);
    if (!place) return null;
    cursor(editor, end(place));
    const { sections } = core.getParts(editor.state);
    const section = sections[core.sectionIdAt(editor.state)];
    const patch = { ...turn(section.page, section.margins), columns: { count: 3, space: 400, separator: false }, titlePage: true, pageNumbers: { start: 5, format: "upperRoman" } };
    if (!core.run(editor, applySetup(patch, "onward"))) return null;
    let index = 0;
    editor.state.doc.nodesBetween(0, editor.state.selection.from, (node, pos) => {
      if (node.attrs.sectionId && pos + node.nodeSize <= editor.state.selection.from) index += 1;
    });
    return { expect: { sections: index, ...patch } };
  },
  "table-borders": (editor) => {
    const grid = table(editor);
    if (!grid) return null;
    cursor(editor, grid.cell(0, 0) + 2);
    const commands = borderCommands({ top: LINE, bottom: LINE, left: LINE, right: LINE, insideH: null });
    return core.run(editor, core.batch(...onWholeTable(...commands))) ? { expect: { border: LINE } } : null;
  },
  "paragraph-borders": (editor) => {
    const place = at(paragraphs(editor), 0.5);
    if (!place) return null;
    cursor(editor, place.pos + 1);
    const borders = { top: { ...LINE, space: 4 }, bottom: { ...LINE, space: 4 } };
    return core.run(editor, core.setParagraph({ borders })) ? { expect: { border: LINE, text: place.node.textContent } } : null;
  },

  "list-legal": (editor) => {
    const list = paragraphs(editor);
    const next = (index: number) => list[index + 1]?.pos === end(list[index]) + 1;
    const start = list.findIndex((_, index) => list[index + 3] && next(index) && next(index + 1) && next(index + 2));
    if (start < 0) return null;
    editor.commands.setTextSelection({ from: list[start].pos + 1, to: end(list[start + 3]) });
    if (!core.run(editor, saveList({ levels: presetLevels("legal", "Article"), numId: null, headings: false }))) return null;
    paragraphs(editor).slice(start + 1, start + 4).forEach(({ pos }, index) => {
      cursor(editor, pos + 1);
      for (let level = 0; level <= index; level += 1) core.run(editor, core.changeListLevel(1));
    });
    return { expect: {} };
  },
  "list-headings": (editor) => {
    if (core.getOutline(editor.state).length < 2) return null;
    return core.run(editor, saveList({ levels: presetLevels("outline", "Article"), numId: null, headings: true })) ? { expect: {} } : null;
  },

  "style-new": (editor) => {
    const { styles } = core.getParts(editor.state);
    const place = at(paragraphs(editor), 0.5);
    if (!place) return null;
    const names = { paragraph: "QA Block", character: "QA Words" };
    const id = freeId(styles, names.paragraph);
    const block = editParagraph(editRun({ id, name: names.paragraph, type: "paragraph", basedOn: styles.defaultParagraphStyle, next: styles.defaultParagraphStyle, quick: true, run: {}, paragraph: {} }, { bold: true, size: 28, color: "2050A0" }),
      { align: "center", spaceBefore: 240, borders: { bottom: LINE } });
    const { draft, idOf } = settleIds(styles, { [id]: block });
    cursor(editor, place.pos + 1);
    if (!core.run(editor, saveStyles(draft, idOf(id)))) return null;
    return { expect: { style: { name: names.paragraph, bold: true, size: 14, color: 0xa05020, align: 1, before: 12 }, text: place.node.textContent } };
  },
  /** Every heading changes: size and color, as "Update to match the selection" does. */
  "style-edit": (editor) => {
    const { styles } = core.getParts(editor.state);
    const style = Object.values(styles.styles).find(({ name }) => /^heading 1$/i.test(name));
    if (!style) return null;
    const next = editRun(style, { size: 50, color: "2050A0", italic: true });
    return core.run(editor, saveStyles({ [style.id]: next })) ? { expect: { style: { name: -2, size: 25, color: 0xa05020, italic: true } } } : null;
  },
  /** One in use if there is, since what has it must go to another. */
  "style-delete": (editor) => {
    const { styles, defaultParagraphStyle } = core.getParts(editor.state).styles;
    const used = new Set<unknown>();
    editor.state.doc.descendants((node) => {
      used.add(node.attrs.styleId);
      node.marks.forEach((mark) => used.add(mark.attrs.styleId));
    });
    const own = Object.values(styles).filter((style) => style.id !== defaultParagraphStyle && !isBuiltIn(style) && /^(paragraph|character)$/.test(style.type));
    const style = own.find(({ id }) => used.has(id)) ?? own[0];
    if (!style) return null;
    const draft: Draft = { [style.id]: null };
    return core.run(editor, saveStyles(draft)) ? { expect: { gone: style.name, id: style.id, used: used.has(style.id) } } : null;
  },

  crop: (editor) => {
    const place = places(editor, (node) => node.type.name === "image")[0];
    if (!place) return null;
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, place.pos)));
    const { width, height, crop } = place.node.attrs;
    const { l = 0, t = 0, r = 0, b = 0 } = crop ?? {};
    const full = { width: width / (1 - (l + r) / 100000), height: height / (1 - (t + b) / 100000) };
    const attrs = cropAttrs(full, { l: 0.1, t: 0.2, r: 0.15, b: 0.05 });
    return core.run(editor, core.setObject(attrs)) ? { expect: { crop: { ...attrs, inline: !place.node.attrs.wrap || place.node.attrs.wrap === "inline" } } } : null;
  },
};

// Mail merge -----------------------------------------------------------------------
const DATA = {
  columns: ["Full name", "Amount", "Extra"],
  records: [["Lucía Ferrer", "1234.5", "one"], ["Owen Tate", "20", ""], ["Marc & Soler <SL>", "", "three"]],
};
export interface Merged { template: Letter; all: Letter; ones: Letter[]; fields: string[] }

/** Puts fields in the body, and in a header, a footer and a note if there are, and merges three records. */
export function merge(editor: Editor): Merged | null {
  const place = at(paragraphs(editor), 0.3);
  if (!place) return null;
  cursor(editor, end(place));
  const add = (instr: string, text: string) => {
    editor.commands.insertContent(" ");
    core.run(editor, core.insertField(instr, "mergeField", text));
  };
  add('MERGEFIELD "Full name"', "«Full name»");
  add('MERGEFIELD Amount \\# "#,##0.00"', "«Amount»");
  add("MERGEFIELD Extra", "«Extra»");
  const added = paragraphs(editor).flatMap(({ node }) => node.toJSON().content as NodeJson[]).find((node) => node.type === "field" && /Full name/.test(String(node.attrs?.instr)))!;
  const parts = core.getParts(editor.state);
  const addTo = (doc: NodeJson): NodeJson => {
    const [first, ...rest] = doc.content ?? [];
    return first?.type === "paragraph" ? { ...doc, content: [{ ...first, content: [...(first.content ?? []), { type: "text", text: " " }, added] }, ...rest] } : doc;
  };
  const { tr } = editor.state;
  for (const [id, story] of Object.entries(parts.stories)) core.setPart(editor.state, tr, ["stories", id, "doc"], addTo(story.doc));
  const note = Object.keys(parts.footnotes)[0];
  if (note) core.setPart(editor.state, tr, ["footnotes", note], addTo(parts.footnotes[note]));
  editor.view.dispatch(tr);

  const letter = { body: editor.getJSON() as NodeJson, parts: core.getParts(editor.state) };
  const finds = DATA.records.map((record) => lookup(DATA, record));
  return {
    template: { body: letter.body, parts: core.partsForSaving(editor.state) }, all: mergeAll(letter, finds, "en-US"),
    ones: finds.map((find) => mergeOne(letter, find, "en-US")), fields: mergeFields(letter.body, letter.parts),
  };
}
