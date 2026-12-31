/** The script as a text: slides with a title, lines and a note. */
import { Fragment, Schema, type Node } from "prosemirror-model";
import { looksSame, type Line, type ListKind, type Run, type SlideInfo, type Written } from "~/app/model";
import { dressed } from "./looks";

export const schema = new Schema({
  // Only pictures are selected as a whole. With Ctrl a click would take a line, and a letter would break its slide.
  nodes: {
    doc: { content: "slide+" },
    slide: {
      content: "title (line | picture)* note", attrs: { id: { default: 0 } }, isolating: true, selectable: false,
      toDOM: () => ["section", { class: "blk" }, 0], parseDOM: [{ tag: "section.blk" }],
    },
    title: { content: "inline*", marks: "look link strong em", defining: true, selectable: false, toDOM: () => ["h2", { class: "ti" }, 0], parseDOM: [{ tag: "h2.ti" }] },
    line: {
      content: "inline*", marks: "look link strong em", attrs: { id: { default: 0 }, list: { default: "none" }, level: { default: 0 } }, selectable: false,
      toDOM: ({ attrs: { list, level } }) => ["p", { class: "li", "data-list": list, "data-level": level }, 0],
      parseDOM: [{ tag: "p.li", getAttrs: (dom) => ({ list: dom.dataset.list ?? "none", level: Number(dom.dataset.level ?? 0) }) }],
    },
    /** A picture has a line of its own. `of` is the line it comes from, for one that is copied or moved. */
    picture: {
      attrs: { id: { default: 0 }, of: { default: 0 } }, atom: true, selectable: true, draggable: false,
      toDOM: ({ attrs: { of } }) => ["figure", { class: "pic", "data-of": of }],
      parseDOM: [{ tag: "figure.pic", getAttrs: (dom) => ({ of: Number(dom.dataset.of ?? 0) }) }],
    },
    /** Its paragraphs are lines of the same text. */
    note: { content: "text*", marks: "", code: true, whitespace: "pre", selectable: false, toDOM: () => ["div", { class: "no" }, 0], parseDOM: [{ tag: "div.no", preserveWhitespace: "full" }] },
    text: { group: "inline" },
    br: { inline: true, group: "inline", selectable: false, linebreakReplacement: true, toDOM: () => ["br"], parseDOM: [{ tag: "br" }], leafText: () => "\n" },
  },
  marks: {
    /** The key of everything else that makes these letters look as they do. It goes with them wherever they go. */
    look: { attrs: { key: {} }, toDOM: ({ attrs: { key } }) => ["span", { ...dressed(key as string) }, 0], parseDOM: [{ tag: "span.look", getAttrs: (dom) => ({ key: dom.dataset.look }) }] },
    /** An address, or "#" and the number of a slide. What is typed after it is not part of it. */
    link: { attrs: { href: {} }, inclusive: false, toDOM: ({ attrs: { href } }) => ["span", { class: "link", "data-href": href as string }, 0], parseDOM: [{ tag: "span.link", getAttrs: (dom) => ({ href: dom.dataset.href }) }] },
    strong: { toDOM: () => ["strong", 0], parseDOM: [{ tag: "strong" }, { tag: "b" }] },
    em: { toDOM: () => ["em", 0], parseDOM: [{ tag: "em" }, { tag: "i" }] },
  },
});
const { slide, title, line, picture, note, br } = schema.nodes;
const { strong, em, link, look } = schema.marks;

/** Numbers for new lines. The engine gives low ones, so these never meet. */
let lastLine = 2 ** 31;
export const newLineId = (): number => (lastLine += 1);

export const inline = (runs: readonly Run[]): Node[] => runs.flatMap(({ text, bold, italic, link: href, look: key }) => {
  const marks = [...(key ? [look.create({ key })] : []), ...(href ? [link.create({ href })] : []), ...(bold ? [strong.create()] : []), ...(italic ? [em.create()] : [])];
  return text.split("\v").flatMap((piece, index) => [...(index ? [br.create(null, null, marks)] : []), ...(piece ? [schema.text(piece, marks)] : [])]);
});
export const runsOf = (node: Node): Run[] => {
  const runs: Run[] = [];
  node.forEach((child) => {
    const text = child.isText ? child.text! : "\v";
    const href = link.isInSet(child.marks)?.attrs.href as string | undefined;
    const key = look.isInSet(child.marks)?.attrs.key as string | undefined;
    const now = { ...(strong.isInSet(child.marks) && { bold: true }), ...(em.isInSet(child.marks) && { italic: true }), ...(href && { link: href }), ...(key && { look: key }) };
    const last = runs.at(-1);
    if (last && looksSame(last, now)) last.text += text;
    else runs.push({ text, ...now });
  });
  return runs;
};

export const lineNode = (runs: readonly Run[], list: ListKind = "none", level = 0, id = newLineId()): Node => line.create({ id, list, level }, inline(runs));
export const pictureNode = (id: number, of = id): Node => picture.create({ id, of });
/** What goes between the title and the notes. */
export const isItem = (node: Node): boolean => node.type === line || node.type === picture;
/** The line of a slide that says nothing below its title: the place to write in it. See `spare.ts`. */
export const spareIn = (node: Node): Node | null => {
  const [first, second] = node.children.filter(isItem);
  return first?.type === line && !second && !first.content.size ? first : null;
};
/** What a slide says between its title and its notes. */
export const itemsIn = (node: Node): Node[] => (spareIn(node) ? [] : node.children.filter(isItem));
export const noteNode = (text: string): Node => note.create(null, text ? schema.text(text) : null);
export const slideNode = ({ id, title: head, lines, notes }: Pick<SlideInfo, "id" | "title" | "lines" | "notes">): Node =>
  slide.create({ id }, Fragment.from([title.create(null, inline(head)), ...lines.map((item) => (item.picture === undefined ? lineNode(item.runs, item.list, item.level, item.id) : pictureNode(item.id, item.picture))), noteNode(notes)]));

/** What the engine gets. It ignores empty lines, which exist only while one writes. */
export function written(node: Node): Written {
  const lines: Line[] = [];
  node.forEach((child) => {
    if (child.type === line && child.content.size) {
      const { id, list, level } = child.attrs as Omit<Line, "runs">;
      lines.push({ id, runs: runsOf(child), list, level });
    } else if (child.type === picture) {
      const { id, of } = child.attrs as { id: number; of: number };
      lines.push({ id, runs: [], list: "none", level: 0, picture: of });
    }
  });
  return { id: node.attrs.id as number, title: runsOf(node.firstChild!), lines, notes: node.lastChild!.textContent };
}
/** Whether the engine gets the same of both. */
export const saysSame = (one: Node, other: Node): boolean => one === other || slideNode(written(one)).eq(slideNode(written(other)));
