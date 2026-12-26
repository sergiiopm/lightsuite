/** Attribute shapes of the document nodes. The contract file has the shared property types. */
import type { ControlLock,
  Border, CellMargins, ParagraphChange, ParagraphProps, RowChange, RunProps, TableBorders, TableControl, TableRegion,
} from "@/model/document";
import type { NodeJson } from "@/model/document";

export type ParagraphAttrs = { [K in keyof Required<ParagraphProps>]: ParagraphProps[K] | null } & {
  styleId: string | null;
  markRun: RunProps | null;
  sectionId: string | null;
  rawPPr: string | null;
  change: ParagraphChange | null;
};

export interface TableWidth { value: number; type: "dxa" | "pct" | "auto" }

export interface TableAttrs {
  styleId: string | null;
  grid: number[] | null;
  width: TableWidth | null;
  align: "left" | "center" | "right" | null;
  indent: number | null;
  layout: "fixed" | "autofit" | null;
  borders: TableBorders | null;
  cellMargins: CellMargins | null;
  look: TableRegion[] | null;
  rawTblPr: string | null;
  /** `w:tblGridChange`: the column widths before a pending change. */
  rawTblGridChange: string | null;
}

/** From the content controls around, the outermost first. */
interface Controlled {
  lock: ControlLock | null;
  controls: TableControl[] | null;
}

export interface TableRowAttrs extends Controlled {
  height: { value: number; rule: "auto" | "exact" | "atLeast" } | null;
  header: boolean | null;
  cantSplit: boolean | null;
  rawTrPr: string | null;
  change: RowChange | null;
}

export interface TableCellAttrs extends Controlled {
  colspan: number;
  rowspan: number;
  colwidth: number[] | null;
  width: number | null;
  borders: Partial<Record<"top" | "bottom" | "left" | "right", Border>> | null;
  shading: string | null;
  margins: Partial<CellMargins> | null;
  vAlign: "top" | "center" | "bottom" | null;
  rawTcPr: string | null;
}

export interface Anchor {
  wrap: "square" | "tight" | "through" | "topAndBottom" | "none";
  hRel?: string;
  hOffset?: number;
  hAlign?: string;
  vRel?: string;
  vOffset?: number;
  vAlign?: string;
  behind?: boolean;
  /** EMU. */
  dist?: { t: number; r: number; b: number; l: number };
}

export interface ImageAttrs {
  mediaId: string | null;
  width: number;
  height: number;
  alt: string | null;
  crop: { l: number; t: number; r: number; b: number } | null;
  rotation: number | null;
  anchor: Anchor | null;
  raw: string | null;
}

export interface ShapeAttrs {
  geometry: string;
  width: number;
  height: number;
  fill: string | null;
  stroke: { color: string; width: number } | null;
  anchor: Anchor | null;
  textDoc: NodeJson | null;
  /** Of the text that has no color of its own, and its place when it is not at the top. Read from the file, never written. */
  textColor?: string | null;
  textAnchor?: "middle" | "bottom" | null;
  /** Word makes it as tall as its text, with this room around, in EMU. Null for a fixed height. Read from the file, never written. */
  fit?: { t: number; r: number; b: number; l: number } | null;
  raw: string | null;
  links?: unknown;
}

export type FieldKind = "page" | "numPages" | "toc" | "ref" | "date" | "mergeField" | "other";
