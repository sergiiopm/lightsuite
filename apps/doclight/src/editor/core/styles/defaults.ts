/** Parts of a new document, with the style ids and names Word uses. */
import type { Border, DocumentParts, Numbering, NumberingLevel, Style, StyleSheet } from "@/model/document";
import { NO_NUMBERING } from "../props";

const headings: [size: number, color: string, before: number, extra?: Style["run"]][] = [
  [32, "2F5496", 240], [26, "2F5496", 40], [24, "1F3763", 40], [22, "2F5496", 40, { italic: true }], [22, "2F5496", 40],
  [22, "1F3763", 40], [22, "1F3763", 40, { italic: true }], [21, "272727", 40], [21, "272727", 40, { italic: true }],
];

const line = (size = 4, color = "auto"): Border => ({ style: "single", size, space: 0, color });

/** Styles that commands need. Added to a document only when they are first used. */
export const BUILT_IN_STYLES: Record<string, Style> = Object.fromEntries(
  ([
    { id: "Normal", name: "Normal", type: "paragraph", quick: true },
    ...headings.map(([size, color, before, extra], index): Style => ({
      id: `Heading${index + 1}`, name: `heading ${index + 1}`, type: "paragraph", basedOn: "Normal", next: "Normal",
      quick: index < 4,
      run: { font: "Calibri Light", size, color, ...extra },
      paragraph: { keepNext: true, keepLines: true, spaceBefore: before, spaceAfter: 0, outlineLevel: index },
    })),
    {
      id: "Title", name: "Title", type: "paragraph", basedOn: "Normal", next: "Normal", quick: true,
      run: { font: "Calibri Light", size: 56, letterSpacing: -10 },
      paragraph: { spaceAfter: 0, line: { value: 240, rule: "auto" }, contextualSpacing: true },
    },
    {
      id: "Subtitle", name: "Subtitle", type: "paragraph", basedOn: "Normal", next: "Normal", quick: true,
      run: { color: "5A5A5A", letterSpacing: 15 },
    },
    {
      id: "ListParagraph", name: "List Paragraph", type: "paragraph", basedOn: "Normal", quick: true,
      paragraph: { indentLeft: 720, contextualSpacing: true },
    },
    {
      id: "Quote", name: "Quote", type: "paragraph", basedOn: "Normal", next: "Normal", quick: true,
      run: { italic: true, color: "404040" },
      paragraph: { spaceBefore: 200, indentLeft: 864, indentRight: 864, align: "center" },
    },
    {
      id: "Caption", name: "caption", type: "paragraph", basedOn: "Normal", next: "Normal",
      run: { italic: true, color: "44546A", size: 18 },
      paragraph: { spaceAfter: 200, line: { value: 240, rule: "auto" } },
    },
    {
      id: "Code", name: "Code", type: "paragraph", basedOn: "Normal",
      run: { font: "Consolas", size: 20 },
      paragraph: { spaceAfter: 0, line: { value: 240, rule: "auto" }, shading: "F2F2F2" },
    },
    { id: "Header", name: "header", type: "paragraph", basedOn: "Normal", paragraph: { spaceAfter: 0 } },
    { id: "Footer", name: "footer", type: "paragraph", basedOn: "Normal", paragraph: { spaceAfter: 0 } },
    {
      id: "FootnoteText", name: "footnote text", type: "paragraph", basedOn: "Normal", run: { size: 20 },
      paragraph: { spaceAfter: 0, line: { value: 240, rule: "auto" } },
    },
    {
      id: "EndnoteText", name: "endnote text", type: "paragraph", basedOn: "Normal", run: { size: 20 },
      paragraph: { spaceAfter: 0, line: { value: 240, rule: "auto" } },
    },
    {
      id: "TOCHeading", name: "TOC Heading", type: "paragraph", basedOn: "Heading1", next: "Normal",
      // Not numbered, even when the headings are.
      paragraph: { outlineLevel: 9, numbering: { numId: NO_NUMBERING, level: 0 } },
    },
    ...Array.from({ length: 9 }, (_, index): Style => ({
      id: `TOC${index + 1}`, name: `toc ${index + 1}`, type: "paragraph", basedOn: "Normal", next: "Normal",
      paragraph: { spaceAfter: 100, ...(index > 0 && { indentLeft: 220 * index }) },
    })),
    { id: "Strong", name: "Strong", type: "character", quick: true, run: { bold: true } },
    { id: "Emphasis", name: "Emphasis", type: "character", quick: true, run: { italic: true } },
    { id: "Hyperlink", name: "Hyperlink", type: "character", run: { color: "0563C1", underline: { style: "single" } } },
    { id: "CodeChar", name: "Code Char", type: "character", run: { font: "Consolas" } },
    { id: "FootnoteReference", name: "footnote reference", type: "character", run: { vertAlign: "superscript" } },
    { id: "EndnoteReference", name: "endnote reference", type: "character", run: { vertAlign: "superscript" } },
    {
      id: "TableNormal", name: "Normal Table", type: "table",
      table: { cellMargins: { top: 0, right: 108, bottom: 0, left: 108 } },
    },
    {
      id: "TableGrid", name: "Table Grid", type: "table", basedOn: "TableNormal",
      paragraph: { spaceAfter: 0, line: { value: 240, rule: "auto" } },
      table: { borders: { top: line(), left: line(), bottom: line(), right: line(), insideH: line(), insideV: line() } },
    },
    {
      id: "GridTable4-Accent1", name: "Grid Table 4 Accent 1", type: "table", basedOn: "TableNormal",
      paragraph: { spaceAfter: 0, line: { value: 240, rule: "auto" } },
      table: {
        bandSize: { rows: 1, cols: 1 },
        borders: Object.fromEntries(
          ["top", "left", "bottom", "right", "insideH", "insideV"].map((side) => [side, line(4, "8EAADB")]),
        ),
        regions: {
          firstRow: { run: { bold: true, color: "FFFFFF" }, shading: "4472C4" },
          lastRow: { run: { bold: true }, borders: { top: { style: "double", size: 4, color: "4472C4" } } },
          firstCol: { run: { bold: true } },
          lastCol: { run: { bold: true } },
          band1Vert: { shading: "D9E2F3" },
          band1Horz: { shading: "D9E2F3" },
        },
      },
    },
  ] satisfies Style[]).map((style) => [style.id, style]),
);

const INITIAL = [
  "Normal", ...headings.map((_, index) => `Heading${index + 1}`), "Title", "Subtitle", "ListParagraph", "Quote",
  "Strong", "Emphasis", "Hyperlink", "TableNormal", "TableGrid",
];

export function createStyleSheet(): StyleSheet {
  return {
    defaults: {
      run: { font: "Calibri", size: 22, lang: "es-ES" },
      paragraph: { spaceAfter: 160, line: { value: 259, rule: "auto" } },
    },
    defaultParagraphStyle: "Normal",
    styles: Object.fromEntries(INITIAL.map((id) => [id, BUILT_IN_STYLES[id]])),
  };
}

export type ListKind = "bullet" | "decimal" | "outline";

const BULLETS: [text: string, font: string][] = [["\uF0B7", "Symbol"], ["o", "Courier New"], ["\uF0A7", "Wingdings"]];
const FORMATS = ["decimal", "lowerLetter", "lowerRoman"];

export function createListLevels(kind: ListKind): NumberingLevel[] {
  return Array.from({ length: 9 }, (_, level): NumberingLevel => {
    const indentLeft = 720 * (level + 1);
    if (kind === "bullet") {
      const [text, font] = BULLETS[level % 3];
      return {
        format: "bullet", text, start: 1, suffix: "tab", align: "left",
        paragraph: { indentLeft, firstLine: -360 }, run: { font },
      };
    }
    if (kind === "outline") {
      const text = Array.from({ length: level + 1 }, (_unused, index) => `%${index + 1}`).join(".") + ".";
      const hanging = 360 + 72 * level;
      return {
        format: "decimal", text, start: 1, suffix: "tab", align: "left",
        paragraph: { indentLeft: 360 * (level + 1), firstLine: -hanging },
      };
    }
    return {
      format: FORMATS[level % 3], text: `%${level + 1}.`, start: 1, suffix: "tab", align: "left",
      paragraph: { indentLeft, firstLine: -360 },
    };
  });
}

export function createParts(overrides: Partial<DocumentParts> = {}): DocumentParts {
  const numbering: Numbering = { lists: {} };
  return {
    styles: createStyleSheet(),
    numbering,
    sections: {
      final: {
        id: "final", type: "nextPage",
        page: { width: 11906, height: 16838, orientation: "portrait" },
        margins: { top: 1417, right: 1701, bottom: 1417, left: 1701, header: 708, footer: 708, gutter: 0 },
        columns: { count: 1, space: 708, separator: false },
        headers: {}, footers: {}, titlePage: false,
      },
    },
    finalSectionId: "final",
    stories: {}, footnotes: {}, endnotes: {}, comments: {}, media: {},
    settings: { trackChanges: false, evenAndOddHeaders: false, defaultTabStop: 708, language: "es-ES", compatibilityMode: 15 },
    ...overrides,
  };
}
