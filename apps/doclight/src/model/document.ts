/**
 * Contract between the native .docx engine (crates/docx) and the editor.
 *
 * Mirrored in Rust by `crates/docx/src/model.rs`. Change both together, and only
 * additively. Lengths keep the units of the file format so nothing is rounded on
 * the way in and out: twips (1/20 pt) for text layout, EMU (1/12700 pt) for
 * drawings, half-points for font sizes. Colors are "RRGGBB" or "auto".
 */

/** ProseMirror node JSON. Node and mark names are listed in ARCHITECTURE.md §3. */
export interface NodeJson {
  type: string;
  attrs?: Record<string, unknown>;
  content?: NodeJson[];
  marks?: MarkJson[];
  text?: string;
}
export interface MarkJson {
  type: string;
  attrs?: Record<string, unknown>;
}

/** What `docx_open` returns. The original package stays in Rust under `id`. */
export interface OpenedDocument {
  id: string;
  body: NodeJson;
  parts: DocumentParts;
  /** Features kept on save but not editable yet, for the "preserved" notice. */
  preserved: PreservedFeature[];
}

/** Everything around the body. The whole object is sent back by `docx_save`. */
export interface DocumentParts {
  styles: StyleSheet;
  numbering: Numbering;
  /** Section properties by id. A paragraph with `sectionId` ends that section. */
  sections: Record<string, Section>;
  /** Section of the content after the last section break. */
  finalSectionId: string;
  /** Header and footer stories (`doc` nodes) by relationship id. */
  stories: Record<string, Story>;
  footnotes: Record<string, NodeJson>;
  endnotes: Record<string, NodeJson>;
  comments: Record<string, Comment>;
  media: Record<string, MediaInfo>;
  settings: Settings;
}

export interface Story {
  kind: "header" | "footer";
  doc: NodeJson;
}

export interface StyleSheet {
  defaults: { run: RunProps; paragraph: ParagraphProps };
  styles: Record<string, Style>;
  defaultParagraphStyle: string;
}

export interface Style {
  id: string;
  name: string;
  type: "paragraph" | "character" | "table" | "numbering";
  basedOn?: string;
  next?: string;
  /** Shown in the style gallery. */
  quick?: boolean;
  hidden?: boolean;
  run?: RunProps;
  paragraph?: ParagraphProps;
  table?: TableStyleProps;
  /** Set by the editor when the style is new or changed; only those are rewritten. */
  dirty?: boolean;
}

export interface RunProps {
  bold?: boolean;
  italic?: boolean;
  underline?: { style: string; color?: string };
  strike?: boolean;
  doubleStrike?: boolean;
  color?: string;
  highlight?: string;
  shading?: string;
  /** Resolved font family; theme fonts are already looked up. */
  font?: string;
  /** Half-points. */
  size?: number;
  vertAlign?: "superscript" | "subscript";
  caps?: boolean;
  smallCaps?: boolean;
  hidden?: boolean;
  /** Twips. */
  letterSpacing?: number;
  /** Half-points. Pairs of letters are kerned from this size up, 0 never. Absent: not read from the file, taken as kerned. */
  kern?: number;
  /** Standard ligatures (`w14:ligatures`). Absent: not read from the file, taken as on. */
  ligatures?: boolean;
  lang?: string;
}

export interface ParagraphProps {
  align?: "left" | "center" | "right" | "justify";
  /** Twips. `firstLine` is negative for a hanging indent. */
  indentLeft?: number;
  indentRight?: number;
  firstLine?: number;
  /** Twips. */
  spaceBefore?: number;
  spaceAfter?: number;
  /** `auto`: 240ths of a line. `exact` and `atLeast`: twips. */
  line?: { value: number; rule: "auto" | "exact" | "atLeast" };
  /** Ignore spacing between paragraphs of the same style. */
  contextualSpacing?: boolean;
  keepNext?: boolean;
  keepLines?: boolean;
  pageBreakBefore?: boolean;
  widowControl?: boolean;
  /** 0-8, or 9 for body text in a style that would inherit another one. */
  outlineLevel?: number;
  shading?: string;
  borders?: Partial<Record<"top" | "bottom" | "left" | "right" | "between", Border>>;
  tabs?: TabStop[];
  /** `null` removes the numbering inherited from the style. */
  numbering?: { numId: string; level: number } | null;
}

export interface Border {
  style: string;
  /** Eighths of a point. */
  size: number;
  /** Points. */
  space?: number;
  color: string;
}

export interface TabStop {
  /** Twips. */
  pos: number;
  align: "left" | "center" | "right" | "decimal" | "bar" | "clear";
  leader?: "dot" | "hyphen" | "underscore" | "middleDot";
}

export type TableRegion =
  | "firstRow" | "lastRow" | "firstCol" | "lastCol"
  | "band1Horz" | "band2Horz" | "band1Vert" | "band2Vert"
  | "nwCell" | "neCell" | "swCell" | "seCell";

export interface CellMargins { top: number; right: number; bottom: number; left: number }
export type TableBorders = Partial<Record<"top" | "bottom" | "left" | "right" | "insideH" | "insideV", Border>>;

export interface TableStyleProps {
  borders?: TableBorders;
  cellMargins?: CellMargins;
  shading?: string;
  bandSize?: { rows: number; cols: number };
  regions?: Partial<Record<TableRegion, {
    run?: RunProps;
    paragraph?: ParagraphProps;
    borders?: TableBorders;
    shading?: string;
  }>>;
}

export interface Numbering {
  /** Levels by `numId`, with overrides already applied. */
  lists: Record<string, NumberingList>;
}
export interface NumberingList {
  abstractId: string;
  levels: NumberingLevel[];
  dirty?: boolean;
}
export interface NumberingLevel {
  /** OOXML `w:numFmt`: decimal, bullet, lowerLetter, upperRoman… */
  format: string;
  /** Level text, e.g. "%1.%2." or the bullet glyph. */
  text: string;
  start: number;
  /** Set when the list restarts from a `w:startOverride`. */
  startOverride?: number;
  /** `w:lvlRestart`: the 1-based level that restarts this one; 0 never restarts. Absent: any higher level. */
  restartAfter?: number;
  /** `w:isLgl`: show every number of the label as decimal. */
  legal?: boolean;
  suffix: "tab" | "space" | "nothing";
  align: "left" | "center" | "right";
  paragraph?: ParagraphProps;
  run?: RunProps;
}

export interface Section {
  id: string;
  /** How this section starts. */
  type: "nextPage" | "continuous" | "evenPage" | "oddPage" | "nextColumn";
  /** Twips, as laid out (landscape already has width > height). */
  page: { width: number; height: number; orientation: "portrait" | "landscape" };
  margins: { top: number; right: number; bottom: number; left: number; header: number; footer: number; gutter: number };
  columns: {
    count: number;
    space: number;
    separator: boolean;
    /** Twips, one per column (`w:equalWidth="0"`); `space` is the gap after it. Absent: all the same. */
    widths?: { width: number; space: number }[];
  };
  /** Story ids. Absent means inherited from the previous section. */
  headers: Partial<Record<"default" | "first" | "even", string>>;
  footers: Partial<Record<"default" | "first" | "even", string>>;
  titlePage: boolean;
  pageNumbers?: { start?: number; format?: string };
  /** How the notes of this section are numbered. Absent: as the settings say. */
  footnotes?: Omit<NoteNumbering, "position">;
  endnotes?: Omit<NoteNumbering, "position">;
  /**
   * XML of the rest of `w:sectPr`: page borders, line numbers, paper code… A section cut from another one takes
   * its `raw`. Do not edit it.
   */
  raw?: string;
  dirty?: boolean;
}

export interface NoteNumbering {
  /** OOXML `w:numFmt`. */
  format?: string;
  start?: number;
  restart?: "continuous" | "eachSect" | "eachPage";
  /** Only in the settings, for the whole document. Endnotes: `sectEnd` or `docEnd`. Footnotes: `pageBottom` or `beneathText`. */
  position?: "pageBottom" | "beneathText" | "sectEnd" | "docEnd";
}

export interface Comment {
  id: string;
  author: string;
  initials?: string;
  /** ISO 8601. */
  date?: string;
  parentId?: string;
  resolved: boolean;
  doc: NodeJson;
}

export interface MediaInfo {
  id: string;
  /** e.g. "image/png". Bytes are fetched with `docx_media`. */
  mime: string;
  /** Pixels, when known. */
  width?: number;
  height?: number;
}

export interface Settings {
  trackChanges: boolean;
  evenAndOddHeaders: boolean;
  /** Twips. */
  defaultTabStop: number;
  /** BCP 47. That of the text: `Normal`, then the document defaults, then the theme. */
  language?: string;
  /** Word compatibility mode; 15 is current. */
  compatibilityMode: number;
  /** For the sections that do not say theirs. */
  footnotes?: NoteNumbering;
  endnotes?: NoteNumbering;
  /** Page borders measured from the text leave the header or the footer out. Read only. */
  bordersSkipHeader?: boolean;
  bordersSkipFooter?: boolean;
}

export interface PreservedFeature {
  kind: "chart" | "smartArt" | "ole" | "macro" | "contentControl" | "signature" | "columns" | "watermark" | "drawing" | "oldImage" | "pageBorder" | "other";
  count: number;
}

/** Who made a tracked change. `raw` is the original element when it came from the file. */
export interface ChangeInfo {
  id: string;
  author: string;
  date?: string | null;
  raw?: string | null;
}
/**
 * `change` attribute of a paragraph. `insertion` and `deletion` are about the paragraph
 * mark; `format` keeps the direct properties before the change.
 */
export interface ParagraphChange {
  insertion?: ChangeInfo;
  deletion?: ChangeInfo;
  format?: ChangeInfo & { before: ParagraphProps & { styleId?: string } };
}
/**
 * `lock` of a `tableRow` or a `tableCell`: what the content controls around it do not allow, with
 * the names of `w:lock`. `contentLocked` protects what it holds, `sdtLocked` the row or cell
 * itself, and `sdtContentLocked` both. Read only: it is worked out from `controls`.
 */
export type ControlLock = "contentLocked" | "sdtLocked" | "sdtContentLocked";

/**
 * `controls` of a `tableRow` or a `tableCell` is a list of these, the outermost first. Neighbours with
 * the same `id` are inside one control. `xml` is the control without its content.
 */
export interface TableControl {
  id: string;
  xml: string;
}

/** `change` attribute of a table row. */
export interface RowChange {
  insertion?: ChangeInfo;
  deletion?: ChangeInfo;
}
