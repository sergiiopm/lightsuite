/** Tracked changes in the properties of tables, rows and cells, which the model keeps as XML (`w:tblPrChange` and the like). */
import type { Attrs, Node as PmNode } from "@tiptap/pm/model";
import { TableMap } from "@tiptap/pm/tables";
import type { ChangeInfo, TableBorders, TableRegion } from "@/model/document";

const PROPERTIES: Record<string, { raw: string; element: string }> = {
  table: { raw: "rawTblPr", element: "tblPr" },
  tableRow: { raw: "rawTrPr", element: "trPr" },
  tableCell: { raw: "rawTcPr", element: "tcPr" },
};

/** The record of a change and, inside it, the properties there were before. */
function recordIn(node: PmNode): { xml: string; before: string; raw: string; element: string } | null {
  const names = PROPERTIES[node.type.name];
  const raw = names && (node.attrs[names.raw] as string | null);
  if (!raw?.includes(`<w:${names.element}Change`)) return null;
  const { element } = names;
  const found = new RegExp(`<w:${element}Change\\b[^>]*?(?:/>|>([\\s\\S]*?)</w:${element}Change>)`).exec(raw);
  if (!found) return null;
  return { xml: found[0], before: new RegExp(`<w:${element}(?:\\s[^>]*)?(?<!/)>([\\s\\S]*)</w:${element}>|$`).exec(found[1] ?? "")?.[1] ?? "", raw, element };
}

const unescape = (text: string) => text.replace(/&(quot|apos|lt|gt|amp);/g, (_, name: string) => ({ quot: '"', apos: "'", lt: "<", gt: ">", amp: "&" })[name]!);
const attr = (xml: string, name: string): string | null => {
  const value = new RegExp(`^[^>]*?\\sw:${name}=(?:"([^"]*)"|'([^']*)')`).exec(xml);
  return value ? unescape(value[1] ?? value[2]) : null;
};

const gridChange = (node: PmNode) => (node.type.name === "table" ? (node.attrs.rawTblGridChange as string | null) : null);

/** The change of the column widths has only an id, so it goes with the first change that has an author in the table. */
export function propertyChange(node: PmNode): ChangeInfo | null {
  const record = recordIn(node);
  const grid = gridChange(node);
  if (!record && grid) {
    let owner: ChangeInfo | null = null;
    node.descendants((inner) => {
      if (!owner && PROPERTIES[inner.type.name] && inner.type !== node.type) owner = propertyChange(inner);
      return !owner && inner.type.name === "tableRow";
    });
    return owner ?? { id: attr(grid, "id") ?? "", author: "" };
  }
  return record && { id: attr(record.xml, "id") ?? "", author: attr(record.xml, "author") ?? "", date: attr(record.xml, "date") ?? undefined };
}

/** The first element with a name, whole. None of those read here contains another one like it. */
const child = (xml: string, name: string): string | null =>
  new RegExp(`<w:${name}(?=[\\s/>])[^>]*?(?:/>|>[\\s\\S]*?</w:${name}>)`).exec(xml)?.[0] ?? null;
const without = (xml: string, ...names: string[]) => names.reduce((rest, name) => rest.replace(child(rest, name) ?? "", ""), xml);
const val = (xml: string, name: string): string | null => {
  const found = child(xml, name);
  return found && attr(found, "val");
};
const isOn = (xml: string, name: string) => {
  const found = child(xml, name);
  return found && !["0", "false", "off"].includes(attr(found, "val") ?? "") ? true : null;
};
const int = (value: string | null) => (value !== null && Number.isFinite(Number(value)) ? Math.round(Number(value)) : null);

function borders(xml: string | null): TableBorders | null {
  if (!xml) return null;
  const found = ["top", "left", "bottom", "right", "insideH", "insideV"].flatMap((side) => {
    const line = child(xml, side) ?? child(xml, side === "left" ? "start" : side === "right" ? "end" : side);
    if (!line) return [];
    const space = int(attr(line, "space"));
    return [[side, {
      style: attr(line, "val") ?? "none", size: int(attr(line, "sz")) ?? 0, ...(space !== null && { space }),
      color: attr(line, "color") ?? "auto",
    }]];
  });
  return found.length ? Object.fromEntries(found) : null;
}

function margins(xml: string | null): Record<string, number> | null {
  if (!xml) return null;
  return Object.fromEntries(["top", "left", "bottom", "right"].flatMap((side) => {
    const found = child(xml, side) ?? child(xml, side === "left" ? "start" : side === "right" ? "end" : side);
    const value = found && int(attr(found, "w"));
    return typeof value === "number" ? [[side, value]] : [];
  }));
}

function look(xml: string | null): TableRegion[] | null {
  if (!xml) return null;
  const bits = parseInt(attr(xml, "val") ?? "0", 16) || 0;
  const flag = (name: string, bit: number) => {
    const value = attr(xml, name);
    return value === null ? (bits & bit) !== 0 : !["0", "false", "off"].includes(value);
  };
  return [
    ...(flag("firstRow", 0x20) ? ["firstRow"] : []), ...(flag("lastRow", 0x40) ? ["lastRow"] : []),
    ...(flag("firstColumn", 0x80) ? ["firstCol"] : []), ...(flag("lastColumn", 0x100) ? ["lastCol"] : []),
    ...(flag("noHBand", 0x200) ? [] : ["band1Horz", "band2Horz"]), ...(flag("noVBand", 0x400) ? [] : ["band1Vert", "band2Vert"]),
  ] as TableRegion[];
}

function width(xml: string | null) {
  if (!xml) return null;
  const text = attr(xml, "w") ?? "0";
  const type = attr(xml, "type") ?? "dxa";
  if (text.endsWith("%")) return { value: Math.round(parseFloat(text) * 50), type: "pct" };
  return { value: int(text) ?? 0, type: type === "nil" ? "auto" : type };
}

/** The same reading the engine does. What it does not model stays in the XML, which is written as it is. */
function read(type: string, xml: string): Attrs {
  if (type === "tableRow") {
    const height = child(xml, "trHeight");
    const rule = height && attr(height, "hRule");
    return {
      height: height && { value: int(attr(height, "val")) ?? 0, rule: !rule || rule === "auto" ? "atLeast" : rule },
      header: isOn(xml, "tblHeader"), cantSplit: isOn(xml, "cantSplit"),
    };
  }
  if (type === "tableCell") {
    const size = width(child(xml, "tcW"));
    const shading = child(xml, "shd");
    return {
      width: size?.type === "dxa" ? size.value : null, colwidth: null,
      borders: borders(child(xml, "tcBorders")), margins: margins(child(xml, "tcMar")), vAlign: val(xml, "vAlign"),
      shading: shading && (attr(shading, attr(shading, "val") === "solid" ? "color" : "fill") ?? "auto"),
    };
  }
  const indent = width(child(xml, "tblInd"));
  const align = val(xml, "jc");
  const cellMargins = margins(child(xml, "tblCellMar"));
  const layout = child(xml, "tblLayout");
  return {
    styleId: val(xml, "tblStyle"), width: width(child(xml, "tblW")), align: align === "start" ? "left" : align === "end" ? "right" : align,
    indent: indent?.type === "dxa" ? indent.value : null, layout: layout && attr(layout, "type"),
    borders: borders(child(xml, "tblBorders")), cellMargins: cellMargins && { top: 0, right: 108, bottom: 0, left: 108, ...cellMargins },
    look: look(child(xml, "tblLook")),
  };
}

/** The widths there were before a pending change of the grid, when they still are one per column. */
function oldGrid(node: PmNode): number[] | null {
  const widths = [...(gridChange(node) ?? "").matchAll(/<w:gridCol\b[^>]*>/g)].map(([column]) => int(attr(column, "w")));
  return widths.length === TableMap.get(node).width && widths.every((value) => value !== null && value > 0) ? (widths as number[]) : null;
}

/** The attributes once the change is accepted, or rejected and the old properties are back. */
export function settleProperties(node: PmNode, accept: boolean): Attrs {
  if (gridChange(node) === null) return settleRecord(node, accept);
  const grid = accept ? null : oldGrid(node);
  return { ...settleRecord(node, accept), rawTblGridChange: null, ...(grid && { grid }) };
}

function settleRecord(node: PmNode, accept: boolean): Attrs {
  const record = recordIn(node);
  if (!record) return node.attrs;
  const { raw } = PROPERTIES[node.type.name];
  if (accept) return { ...node.attrs, [raw]: record.raw.replace(record.xml, "") || null };
  // Exceptions of a row travel before its properties and have a record of their own.
  const exceptions = /^<w:tblPrEx\b[\s\S]*?<\/w:tblPrEx>/.exec(record.raw)?.[0] ?? "";
  const before = without(record.before, "gridSpan", "vMerge", "gridBefore", "gridAfter");
  return { ...node.attrs, ...read(node.type.name, before), [raw]: exceptions + before || null };
}
