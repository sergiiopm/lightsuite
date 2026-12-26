import { Node, type NodeConfig } from "@tiptap/core";
import type { DOMOutputSpec, Node as PmNode } from "@tiptap/pm/model";
import type { ParagraphProps } from "@/model/document";
import { NO_NUMBERING, PARAGRAPH_KEYS, attrsToParagraphProps } from "../props";
import {
  DEFAULT_PARAGRAPH_CLASS, DEFAULT_TABLE_CLASS, listClass, paragraphStyleClass, tableStyleClass,
} from "../styles/classes";
import { paperCss } from "../styles/colors";
import { cellBordersCss, cellMarginsCss, paragraphCss, tableBordersCss } from "../styles/declarations";
import { emuCss, twipsCss } from "../units";
import { rawCellCss, rawInlineDom, rawParagraphClass } from "./raw";
import type { ImageAttrs, ShapeAttrs, TableAttrs, TableCellAttrs, TableRowAttrs } from "./shapes";

type AttrSpec = Record<string, { default: unknown; rendered: false }>;

/** Attributes live in the document, not in the DOM, so a paragraph stays one light element. */
function attrs(defaults: Record<string, unknown>): AttrSpec {
  return Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, { default: value, rendered: false }]));
}
const nulls = (...names: string[]) => attrs(Object.fromEntries(names.map((name) => [name, null])));

const compact = (dom: Record<string, string | null | undefined | false>) =>
  Object.fromEntries(Object.entries(dom).filter(([, value]) => value)) as Record<string, string>;

export const Doc = Node.create({ name: "doc", topNode: true, content: "block+" });
export const Text = Node.create({ name: "text", group: "inline" });

export function paragraphDomAttrs(node: PmNode): Record<string, string> {
  const { styleId, numbering, change } = node.attrs;
  const classes = [styleId ? paragraphStyleClass(styleId) : DEFAULT_PARAGRAPH_CLASS];
  if (numbering) {
    classes.push(numbering.numId === NO_NUMBERING ? "n-none" : listClass(numbering.numId, numbering.level));
  }
  if (change) {
    if (change.insertion) classes.push("dl-mark-ins");
    if (change.deletion) classes.push("dl-mark-del");
    if (change.format) classes.push("dl-fmt");
  }
  if (node.attrs.rawPPr) classes.push(rawParagraphClass(node.attrs.rawPPr));
  return compact({ class: classes.join(" ").trim(), style: paragraphCss(attrsToParagraphProps(node.attrs)) });
}

/** Attributes for paragraphs in HTML from elsewhere. Pasting uses the richer converter in `clipboard/`. */
function parseParagraph(element: HTMLElement): Partial<ParagraphProps> {
  const align = element.style.textAlign;
  return ["left", "center", "right", "justify"].includes(align) ? { align: align as ParagraphProps["align"] } : {};
}

export const Paragraph = Node.create({
  name: "paragraph",
  group: "block",
  content: "inline*",
  addAttributes: () => nulls("styleId", ...PARAGRAPH_KEYS, "markRun", "sectionId", "rawPPr", "change"),
  parseHTML: () =>
    ["p", "h1", "h2", "h3", "h4", "h5", "h6"].map((tag) => ({
      tag,
      getAttrs: (element) => ({
        ...parseParagraph(element),
        ...(tag === "p" ? {} : { styleId: `Heading${tag[1]}` }),
      }),
    })),
  renderHTML: ({ node }) => ["p", paragraphDomAttrs(node), 0],
});

export function tableDomAttrs(node: PmNode): Record<string, string> {
  const { styleId, width, align, indent, layout, borders, cellMargins, grid } = node.attrs as TableAttrs;
  let style = "";
  if (width?.type === "dxa" && width.value > 0) style += `width:${twipsCss(width.value)};`;
  else if (width?.type === "pct") style += `width:${width.value / 50}%;`;
  else if (grid?.length) style += `width:${twipsCss(grid.reduce((sum, value) => sum + value, 0))};`;
  if (align === "center") style += "margin-left:auto;margin-right:auto;";
  else if (align === "right") style += "margin-left:auto;";
  else if (indent) style += `margin-left:${twipsCss(indent)};`;
  if (borders) style += tableBordersCss(borders);
  if (cellMargins) style += cellMarginsCss(cellMargins);
  return compact({
    class: [
      "dl-table",
      styleId ? tableStyleClass(styleId) : DEFAULT_TABLE_CLASS,
      layout === "autofit" || !layout ? "" : "dl-fixed",
      borders ? "tb-direct" : "",
    ].filter(Boolean).join(" "),
    style,
  });
}

/** Tiptap calls this for every node, with `this.name` of the node being built, so the owner is named here. */
const role = (name: string, tableRole: string): Partial<NodeConfig> => ({
  extendNodeSchema: (extension) => (extension.name === name ? { tableRole } : {}),
});

export const Table = Node.create({
  name: "table",
  group: "block",
  content: "tableRow+",
  isolating: true,
  ...role("table", "table"),
  addAttributes: () =>
    nulls("styleId", "grid", "width", "align", "indent", "layout", "borders", "cellMargins", "look", "rawTblPr", "rawTblGridChange"),
  parseHTML: () => [{ tag: "table" }],
  renderHTML: ({ node }) => ["table", tableDomAttrs(node), ["tbody", 0]],
});

export const TableRow = Node.create({
  name: "tableRow",
  content: "tableCell+",
  ...role("tableRow", "row"),
  addAttributes: () => nulls("height", "header", "cantSplit", "rawTrPr", "change", "lock", "controls"),
  parseHTML: () => [{ tag: "tr" }],
  renderHTML: ({ node }) => {
    const { height, header, change } = node.attrs as TableRowAttrs;
    return ["tr", compact({
      class: [header && "dl-header", change?.insertion && "dl-row-ins", change?.deletion && "dl-row-del"]
        .filter(Boolean).join(" "),
      style: height && height.value > 0 && `height:${twipsCss(height.value)}`,
    }), 0];
  },
});

export function cellDomAttrs(node: PmNode): Record<string, string> {
  const { colspan, rowspan, borders, shading, margins, vAlign } = node.attrs as TableCellAttrs;
  let style = "";
  if (shading) style += `background-color:${paperCss(shading, "transparent")};`;
  if (borders) style += cellBordersCss(borders);
  if (margins) {
    for (const side of ["top", "right", "bottom", "left"] as const) {
      const value = margins[side];
      if (value !== undefined) style += `padding-${side}:${twipsCss(value)};`;
    }
  }
  if (vAlign && vAlign !== "top") style += `vertical-align:${vAlign === "center" ? "middle" : "bottom"};`;
  if (node.attrs.rawTcPr) style += rawCellCss(node.attrs.rawTcPr);
  return compact({
    colspan: colspan > 1 && String(colspan),
    rowspan: rowspan > 1 && String(rowspan),
    style,
  });
}

export const TableCell = Node.create({
  name: "tableCell",
  content: "block+",
  isolating: true,
  ...role("tableCell", "cell"),
  addAttributes: () => ({
    ...attrs({ colspan: 1, rowspan: 1 }),
    ...nulls("colwidth", "width", "borders", "shading", "margins", "vAlign", "rawTcPr", "lock", "controls"),
  }),
  parseHTML: () =>
    ["td", "th"].map((tag) => ({
      tag,
      getAttrs: (element) => ({
        colspan: (element as HTMLTableCellElement).colSpan || 1,
        rowspan: (element as HTMLTableCellElement).rowSpan || 1,
      }),
    })),
  renderHTML: ({ node }) => ["td", cellDomAttrs(node), 0],
});

export const RawBlock = Node.create({
  name: "rawBlock",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes: () => attrs({ xml: "", label: "", text: "", links: null }),
  renderHTML: ({ node }) => ["div", { class: "dl-raw-block", title: node.attrs.label }, node.attrs.text || node.attrs.label],
});

export const SdtBlock = Node.create({
  name: "sdtBlock",
  group: "block",
  content: "block+",
  addAttributes: () => nulls("rawSdtPr", "kind", "instr"),
  renderHTML: ({ node }) => ["div", compact({ class: "dl-sdt", "data-kind": node.attrs.kind }), 0],
});

interface LeafOptions {
  dom: DOMOutputSpec;
  leafText: string;
  tag?: string;
}
const leaf = (name: string, { dom, leafText, tag }: LeafOptions) =>
  Node.create({
    name,
    group: "inline",
    inline: true,
    selectable: false,
    ...({ linebreakReplacement: name === "hardBreak" } as object),
    extendNodeSchema(extension) {
      return extension.name === name ? { leafText: () => leafText } : {};
    },
    parseHTML: () => (tag ? [{ tag }] : []),
    renderHTML: () => dom,
  });

export const Tab = leaf("tab", { dom: ["span", { class: "dl-tab" }, "\t"], leafText: "\t", tag: "span.dl-tab" });
export const HardBreak = leaf("hardBreak", { dom: ["br"], leafText: "\n", tag: "br" });
export const PageBreak = leaf("pageBreak", {
  dom: ["span", { class: "dl-page-break", contenteditable: "false" }], leafText: "\n", tag: "span.dl-page-break",
});
export const ColumnBreak = leaf("columnBreak", {
  dom: ["span", { class: "dl-column-break", contenteditable: "false" }], leafText: "\n", tag: "span.dl-column-break",
});
export const NoBreakHyphen = leaf("noBreakHyphen", {
  dom: ["span", { class: "dl-nbh" }, "\u2011"], leafText: "\u2011", tag: "span.dl-nbh",
});
export const SoftHyphen = leaf("softHyphen", {
  dom: ["span", { class: "dl-shy" }, "\u00ad"], leafText: "\u00ad", tag: "span.dl-shy",
});

const objectStyle = (node: PmNode) => {
  const { width, height } = node.attrs as ImageAttrs | ShapeAttrs;
  return `width:${emuCss(width)};height:${emuCss(height)}`;
};

export const Image = Node.create({
  name: "image",
  group: "inline",
  inline: true,
  atom: true,
  draggable: true,
  addAttributes: () => ({
    ...attrs({ width: 0, height: 0 }),
    ...nulls("mediaId", "alt", "crop", "rotation", "anchor", "raw", "links"),
  }),
  renderHTML: ({ node }) => ["img", compact({ class: "dl-image", alt: node.attrs.alt, style: objectStyle(node) })],
});

export const Shape = Node.create({
  name: "shape",
  group: "inline",
  inline: true,
  atom: true,
  draggable: true,
  addAttributes: () => ({
    ...attrs({ geometry: "rect", width: 0, height: 0 }),
    ...nulls("fill", "stroke", "anchor", "textDoc", "textColor", "textAnchor", "fit", "raw", "links"),
  }),
  renderHTML: ({ node }) => ["span", { class: "dl-shape", style: objectStyle(node) }],
});

export const MathNode = Node.create({
  name: "math",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => attrs({ omml: "", display: false }),
  renderHTML: () => ["span", { class: "dl-math" }],
});

export const Field = Node.create({
  name: "field",
  group: "inline",
  inline: true,
  content: "inline*",
  addAttributes: () => ({ ...attrs({ instr: "", kind: "other", dirty: false }), ...nulls("raw", "locked") }),
  renderHTML: ({ node }) => ["span", { class: "dl-field", "data-kind": node.attrs.kind }, 0],
});

const noteRef = (name: string) =>
  Node.create({
    name,
    group: "inline",
    inline: true,
    atom: true,
    addAttributes: () => nulls("noteId", "customMark"),
    renderHTML: ({ node }) => ["sup", compact({ class: "dl-note-ref", "data-mark": node.attrs.customMark })],
  });
export const FootnoteRef = noteRef("footnoteRef");
export const EndnoteRef = noteRef("endnoteRef");

const bookmark = (name: string) =>
  Node.create({
    name,
    group: "inline",
    inline: true,
    atom: true,
    selectable: false,
    addAttributes: () => nulls("id", "name"),
    renderHTML: () => ["span", { class: "dl-bookmark" }],
  });
export const BookmarkStart = bookmark("bookmarkStart");
export const BookmarkEnd = bookmark("bookmarkEnd");

export const RawInline = Node.create({
  name: "rawInline",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => attrs({ xml: "", label: "", text: "", links: null }),
  renderHTML: ({ node }) => rawInlineDom(node.attrs as { xml: string; label: string; text: string }),
});

export const nodeExtensions = [
  Doc, Paragraph, Text, Table, TableRow, TableCell, RawBlock, SdtBlock, Tab, HardBreak, PageBreak, ColumnBreak,
  NoBreakHyphen, SoftHyphen, Image, Shape, MathNode, Field, FootnoteRef, EndnoteRef, BookmarkStart, BookmarkEnd,
  RawInline,
];
