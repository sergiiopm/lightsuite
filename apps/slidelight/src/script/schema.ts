/** The script as a text: slides with a title, lines and a note. */
import { Fragment, Schema, type Node } from "prosemirror-model";
import type { Line, ListKind, Run, SlideInfo, Written } from "~/app/model";

export const schema = new Schema({
  nodes: {
    doc: { content: "slide+" },
    slide: {
      content: "title line* note", attrs: { id: { default: 0 } }, isolating: true,
      toDOM: () => ["section", { class: "blk" }, 0], parseDOM: [{ tag: "section.blk" }],
    },
    title: { content: "inline*", marks: "strong em", defining: true, toDOM: () => ["h2", { class: "ti" }, 0], parseDOM: [{ tag: "h2.ti" }] },
    line: {
      content: "inline*", marks: "strong em", attrs: { id: { default: 0 }, list: { default: "none" }, level: { default: 0 } },
      toDOM: ({ attrs: { list, level } }) => ["p", { class: "li", "data-list": list, "data-level": level }, 0],
      parseDOM: [{ tag: "p.li", getAttrs: (dom) => ({ list: dom.dataset.list ?? "none", level: Number(dom.dataset.level ?? 0) }) }],
    },
    /** Its paragraphs are lines of the same text. */
    note: { content: "text*", marks: "", code: true, whitespace: "pre", toDOM: () => ["div", { class: "no", spellcheck: "true" }, 0], parseDOM: [{ tag: "div.no", preserveWhitespace: "full" }] },
    text: { group: "inline" },
    br: { inline: true, group: "inline", selectable: false, linebreakReplacement: true, toDOM: () => ["br"], parseDOM: [{ tag: "br" }], leafText: () => "\n" },
  },
  marks: {
    strong: { toDOM: () => ["strong", 0], parseDOM: [{ tag: "strong" }, { tag: "b" }] },
    em: { toDOM: () => ["em", 0], parseDOM: [{ tag: "em" }, { tag: "i" }] },
  },
});
const { slide, title, line, note, br } = schema.nodes;
const { strong, em } = schema.marks;

/** Numbers for new lines. The engine gives low ones, so these never meet. */
let lastLine = 2 ** 31;
export const newLineId = (): number => (lastLine += 1);

const inline = (runs: readonly Run[]): Node[] => runs.flatMap(({ text, bold, italic }) => {
  const marks = [...(bold ? [strong.create()] : []), ...(italic ? [em.create()] : [])];
  return text.split("\v").flatMap((piece, index) => [...(index ? [br.create(null, null, marks)] : []), ...(piece ? [schema.text(piece, marks)] : [])]);
});
export const runsOf = (node: Node): Run[] => {
  const runs: Run[] = [];
  node.forEach((child) => {
    const text = child.isText ? child.text! : "\v";
    const bold = strong.isInSet(child.marks) !== undefined;
    const italic = em.isInSet(child.marks) !== undefined;
    const last = runs.at(-1);
    if (last && Boolean(last.bold) === bold && Boolean(last.italic) === italic) last.text += text;
    else runs.push({ text, ...(bold && { bold }), ...(italic && { italic }) });
  });
  return runs;
};

export const lineNode = (runs: readonly Run[], list: ListKind = "none", level = 0, id = newLineId()): Node => line.create({ id, list, level }, inline(runs));
export const noteNode = (text: string): Node => note.create(null, text ? schema.text(text) : null);
export const slideNode = ({ id, title: head, lines, notes }: Pick<SlideInfo, "id" | "title" | "lines" | "notes">): Node =>
  slide.create({ id }, Fragment.from([title.create(null, inline(head)), ...lines.map((item) => lineNode(item.runs, item.list, item.level, item.id)), noteNode(notes)]));

/** What the engine gets. It ignores empty lines, which exist only while one writes. */
export function written(node: Node): Written {
  const lines: Line[] = [];
  node.forEach((child) => {
    if (child.type === line && child.content.size) {
      const { id, list, level } = child.attrs as Omit<Line, "runs">;
      lines.push({ id, runs: runsOf(child), list, level });
    }
  });
  return { id: node.attrs.id as number, title: runsOf(node.firstChild!), lines, notes: node.lastChild!.textContent };
}
