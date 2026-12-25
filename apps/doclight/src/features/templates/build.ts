/** Pieces to write a template: short names for the nodes and a style sheet with one voice. */
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { createParts, createStatePlugins, doclightSchema, getOutline, insertToc } from "@/editor/core";
import type { Border, DocumentParts, NodeJson, NumberingLevel, ParagraphProps, RunProps, Section, Style } from "@/model/document";

export type Language = "es" | "en";
export interface Template { body: NodeJson; parts: DocumentParts }
export type Inline = string | NodeJson | (string | NodeJson)[];
type ParagraphAttrs = ParagraphProps & { styleId?: string };

const inline = (content: Inline): NodeJson[] =>
  (Array.isArray(content) ? content : [content]).filter((item) => item !== "").map((item) => (typeof item === "string" ? { type: "text", text: item } : item));
export const strong = (text: string): NodeJson => ({ type: "text", text, marks: [{ type: "bold", attrs: { on: true } }] });
export const tab: NodeJson = { type: "tab" };
export const br: NodeJson = { type: "hardBreak" };
export const p = (styleId: string | null, content: Inline = "", attrs: ParagraphProps = {}): NodeJson =>
  ({ type: "paragraph", attrs: { ...(styleId && { styleId }), ...attrs } satisfies ParagraphAttrs, content: inline(content) });
export const each = (styleId: string, ...items: Inline[]) => items.map((item) => p(styleId, item));
const field = (kind: string, instr: string, text: string): NodeJson => ({ type: "field", attrs: { kind, instr }, content: [{ type: "text", text }] });

export interface TableOptions {
  /** Relative widths. */
  columns: number[];
  align?: ParagraphProps["align"][];
  look?: string[];
  styleId?: string;
}
export function table(width: number, rows: Inline[][], { columns, align = [], look = ["firstRow"], styleId = "RuledTable" }: TableOptions): NodeJson {
  const sum = columns.reduce((total, value) => total + value, 0);
  const grid = columns.map((value) => Math.round((width * value) / sum));
  return {
    type: "table", attrs: { styleId, grid, width: { value: 5000, type: "pct" }, layout: "fixed", look },
    content: rows.map((cells, index) => ({
      type: "tableRow", attrs: { cantSplit: true, ...(index === 0 && look.includes("firstRow") && { header: true }) },
      content: cells.map((cell, column) => ({
        // The last column reaches the end of the rules.
        type: "tableCell", attrs: { width: grid[column], ...(column === cells.length - 1 && { margins: { top: 100, right: 0, bottom: 100, left: 0 } }) },
        // A short table stays in one page.
        content: [p("TableText", cell, { ...(align[column] && { align: align[column] }), ...(index < rows.length - 1 && { keepNext: true }) })],
      })),
    })),
  };
}

const rule = (size: number, color: string): Border => ({ style: "single", size, space: 0, color });
const none: Border = { style: "nil", size: 0, space: 0, color: "auto" };

export interface Look {
  body: string;
  heading: string;
  /** Half-points. */
  size: number;
  /** Line spacing in 240ths. */
  line: number;
  margins?: Partial<Section["margins"]>;
  numbered?: boolean;
}
type Patch = { run?: RunProps; paragraph?: ParagraphProps; name?: string; next?: string; basedOn?: string; type?: Style["type"]; table?: Style["table"]; quick?: boolean };

const GRAY = "595959";
export const level = (format: string, text: string, indentLeft: number, hanging: number, extra: Partial<NumberingLevel> = {}): NumberingLevel =>
  ({ format, text, start: 1, suffix: "tab", align: "left", paragraph: { indentLeft, firstLine: -hanging }, ...extra });

/** Styles every template shares, with the names Word knows so that both programs translate them. */
function baseStyles(look: Look, tableText: string): Record<string, Patch> {
  const { heading, body, size } = look;
  const title = (points: number, spaceBefore: number, spaceAfter: number, outlineLevel: number): Patch => ({
    run: { font: heading, size: points * 2, color: "auto", bold: heading === body, italic: false },
    paragraph: { spaceBefore, spaceAfter, outlineLevel, keepNext: true, keepLines: true, line: { value: 252, rule: "auto" } },
  });
  const rules = rule(4, "BFBFBF");
  return {
    Normal: { run: { font: body, size }, paragraph: { spaceAfter: 140, line: { value: look.line, rule: "auto" } } },
    Title: { run: { font: heading, size: 56, letterSpacing: -8, bold: heading === body }, paragraph: { spaceAfter: 100, line: { value: 228, rule: "auto" }, contextualSpacing: false } },
    Subtitle: { run: { color: GRAY, size: 26, letterSpacing: 0 }, paragraph: { spaceAfter: 280 } },
    Heading1: title(16, 400, 120, 0),
    Heading2: title(12.5, 280, 80, 1),
    Heading3: title(11, 200, 60, 2),
    ListBullet: { name: "List Bullet", quick: true, paragraph: { spaceAfter: 60, numbering: { numId: "1", level: 0 } } },
    ListNumber: { name: "List Number", quick: true, paragraph: { spaceAfter: 60, numbering: { numId: "2", level: 0 } } },
    Header: { name: "header", run: { color: GRAY, size: 17 }, paragraph: { spaceAfter: 0 } },
    Footer: { name: "footer", run: { color: GRAY, size: 17 }, paragraph: { spaceAfter: 0 } },
    TOCHeading: { name: "TOC Heading", basedOn: "Normal", next: "Normal", run: { font: heading, size: 25, bold: heading === body }, paragraph: { spaceBefore: 480, spaceAfter: 120, keepNext: true } },
    TOC1: { name: "toc 1", next: "Normal", paragraph: { spaceAfter: 80 } },
    TOC2: { name: "toc 2", next: "Normal", run: { color: GRAY }, paragraph: { spaceAfter: 60, indentLeft: 440 } },
    TableText: { name: tableText, quick: true, paragraph: { spaceAfter: 0, align: "left", line: { value: 252, rule: "auto" } } },
    RuledTable: {
      name: "Ruled Table", type: "table", basedOn: "TableNormal",
      table: {
        cellMargins: { top: 100, right: 120, bottom: 100, left: 0 },
        borders: { top: none, left: none, right: none, insideV: none, bottom: rules, insideH: rules },
        regions: {
          firstRow: { run: { bold: true }, borders: { bottom: rule(8, "404040") } },
          lastRow: { run: { bold: true }, borders: { top: rule(8, "404040") } },
          firstCol: { run: { bold: true } },
        },
      },
    },
    OpenTable: {
      name: "Open Table", type: "table", basedOn: "TableNormal",
      table: { cellMargins: { top: 0, right: 0, bottom: 0, left: 0 } },
    },
  };
}

export interface Sheet { language: Language; paper: Paper; look: Look; styles?: Record<string, Patch>; lists?: Record<string, NumberingLevel[]>; footer?: Inline; coverWithoutFooter?: boolean }
export type Paper = "a4" | "letter";

export const textWidth = (parts: DocumentParts): number => {
  const { page, margins } = parts.sections.final;
  return page.width - margins.left - margins.right;
};

/** `footer`: text at the left of the page number. */
export function sheet({ language, paper, look, styles = {}, lists = {}, footer, coverWithoutFooter }: Sheet): DocumentParts {
  const parts = createParts();
  const lang = language === "es" ? "es-ES" : paper === "letter" ? "en-US" : "en-GB";
  const page = { width: paper === "letter" ? 12240 : 11906, height: paper === "letter" ? 15840 : 16838, orientation: "portrait" as const };
  const margins = { ...parts.sections.final.margins, top: 1600, bottom: 1500, footer: 760, ...look.margins };
  parts.settings = { ...parts.settings, language: lang };
  const own = baseStyles(look, language === "es" ? "Texto de tabla" : "Table Text");
  const all = { ...own, ...Object.fromEntries(Object.entries(styles).map(([id, patch]) => {
    const base = own[id];
    return [id, base ? { ...base, ...patch, run: { ...base.run, ...patch.run }, paragraph: { ...base.paragraph, ...patch.paragraph } } : patch];
  })) };
  const sheetStyles = { ...parts.styles.styles };
  for (const [id, patch] of Object.entries(all)) {
    const old = sheetStyles[id];
    sheetStyles[id] = {
      ...(old ?? { id, name: id, type: "paragraph", basedOn: "Normal" }), ...patch,
      ...(patch.run && { run: { ...old?.run, ...patch.run } }), ...(patch.paragraph && { paragraph: { ...old?.paragraph, ...patch.paragraph } }), dirty: true,
    };
  }
  sheetStyles.Normal = { ...sheetStyles.Normal, run: { ...sheetStyles.Normal.run, lang } };
  parts.styles = { ...parts.styles, defaults: { ...parts.styles.defaults, run: { ...parts.styles.defaults.run, lang } }, styles: sheetStyles };
  const levels: Record<string, NumberingLevel[]> = {
    1: [level("bullet", "•", 360, 260, { run: { font: "Calibri" } }), level("bullet", "–", 720, 260, { run: { font: "Calibri" } })],
    2: [level("decimal", "%1.", 360, 360), level("lowerLetter", "%2.", 720, 360)],
    ...lists,
  };
  parts.numbering = { lists: Object.fromEntries(Object.entries(levels).map(([id, own]) => [id, { abstractId: id, levels: own, dirty: true }])) };
  parts.sections = { final: { ...parts.sections.final, page, margins, titlePage: Boolean(coverWithoutFooter), dirty: true } };
  if (footer !== undefined) {
    const pages: Inline = [...inline(footer), tab, field("page", "PAGE", "1"), language === "es" ? " de " : " of ", field("numPages", "NUMPAGES", "1")];
    parts.stories = { footer: { kind: "footer", doc: { type: "doc", content: [p("Footer", pages, { tabs: [{ pos: textWidth(parts), align: "right" }] })] } } };
    parts.sections.final.footers = { default: "footer" };
  }
  return parts;
}

/** Writes the contents before the first heading, as the command would. `pages`: page of each heading, in order. */
export function withToc({ body, parts }: Template, title: string, pages: number[]): Template {
  let state = EditorState.create({ doc: doclightSchema().nodeFromJSON(body), plugins: createStatePlugins(parts) });
  const headings = getOutline(state).filter((item) => item.level < 2);
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, headings[0].pos + 1)));
  insertToc({ title, levels: 2, pageOf: (pos) => pages[headings.findIndex((item) => item.pos === pos)] ?? null })(state, (tr) => { state = state.apply(tr); });
  return { body: state.doc.toJSON() as NodeJson, parts };
}
