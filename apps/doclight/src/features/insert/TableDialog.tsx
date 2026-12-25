import { CellSelection } from "@tiptap/pm/tables";
import { useMemo, useState, type CSSProperties } from "react";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { styleName } from "@/app/style-names";
import {
  BUILT_IN_STYLES, batch, distributeColumns, getParts, run, setCells, setColumnWidth, setRows, setTable, setTableStyle, toggleHeaderRow, toggleTableRegion,
  type Command, type TableAttrs, type TableCellAttrs, type TableRowAttrs,
} from "@/editor/core";
import type { Border, CellMargins, DocumentParts, NodeJson, TableRegion } from "@/model/document";
import { Button, Checkbox, Dialog, NumberField, Select } from "@/ui";
import { DocPreview } from "../shared/DocPreview";
import { ColorField, Group, LengthField, LineFields, Row, Tabs, isLine, lineCss } from "../shared/controls";
import "./insert.css";
import "./messages";
import { EDGES, borderCommands, onWholeTable, setTableWidth, shownBorders, tableInfo, tableStyleValue, type Edge } from "./table";

type Tab = "table" | "rows" | "cells" | "borders";
export interface TableProps { tab?: Tab }
const REGIONS = ["firstRow", "lastRow", "band1Horz", "firstCol", "lastCol", "band1Vert"] as const satisfies TableRegion[];
const SIDES = ["top", "bottom", "left", "right"] as const;

export default function TableDialog({ editor, props, close }: PanelProps<TableProps | undefined>) {
  const [info] = useState(() => tableInfo(editor.state));
  if (!info) return null;
  return <Form {...{ editor, close, info }} first={props?.tab ?? "table"} />;
}

function Form({ editor, close, info, first }: { editor: PanelProps["editor"]; close(): void; info: NonNullable<ReturnType<typeof tableInfo>>; first: Tab }) {
  const parts = getParts(editor.state);
  const table = info.table.attrs as TableAttrs;
  const cell = info.cell.attrs as TableCellAttrs;
  const row = info.rowNode.attrs as TableRowAttrs;
  const [tab, setTab] = useState<Tab>(first);
  // Only what has been touched is written, so a mixed selection keeps the rest.
  const [style, setStyle] = useState<string | null>(null);
  const [look, setLook] = useState<TableRegion[]>(table.look ?? ["firstRow", "firstCol", "band1Horz"]);
  const [general, setGeneral] = useState<Partial<TableAttrs>>({});
  const [column, setColumn] = useState<number | "even" | null>(null);
  const [rows, setRowAttrs] = useState<Partial<TableRowAttrs>>({});
  const [cells, setCellAttrs] = useState<Partial<TableCellAttrs>>({});
  const [margins, setMargins] = useState<Partial<CellMargins>>({});
  const [borders, setBorders] = useState<Partial<Record<Edge, Border | null>>>({});
  const [line, setLine] = useState<Border>({ style: "single", size: 4, color: "auto" });
  const [scope, setScope] = useState<"all" | "selection">(editor.state.selection instanceof CellSelection ? "selection" : "all");
  const whole = scope === "all";

  const now = { ...table, ...general };
  const rowNow = { ...row, ...rows };
  const total = (table.grid ?? []).reduce((sum, value) => sum + value, 0);
  const width = now.width ?? { type: "auto" as const, value: 0 };
  const tableMargins = { ...{ top: 0, right: 108, bottom: 0, left: 108 }, ...tableStyleValue(parts.styles, table.styleId, "cellMargins"), ...table.cellMargins };
  const marginsNow = { ...tableMargins, ...(whole ? {} : cell.margins), ...margins };
  const shown = useMemo(() => shownBorders(editor.state, whole), [whole]);
  const bordersNow = style ? { ...tableStyleValue(sheetWith(parts), style, "borders"), ...borders } : { ...shown, ...borders };

  const apply = () => {
    const before = table.look ?? ["firstRow", "firstCol", "band1Horz"];
    const inCells: Command[] = [];
    if (Object.keys(cells).length) inCells.push(setCells(cells));
    if (Object.keys(margins).length) inCells.push(whole ? setTable({ cellMargins: marginsNow }) : setCells({ margins: { ...cell.margins, ...margins } }));
    if (whole && Object.keys(margins).length) inCells.push(setCells({ margins: null }));
    inCells.push(...borderCommands(borders));
    const { width: size, ...rest } = general;
    const commands: Command[] = [
      ...(style && style !== table.styleId ? [setTableStyle(style)] : []),
      ...REGIONS.filter((region) => before.includes(region) !== look.includes(region)).map(toggleTableRegion),
      ...(Object.keys(rest).length ? [setTable(rest)] : []),
      ...(size ? [size.type === "dxa" ? setTableWidth(size.value) : setTable({ width: size })] : []),
      ...(column === "even" ? [distributeColumns] : column !== null ? [setColumnWidth(column)] : []),
      ...("height" in rows || "cantSplit" in rows ? [setRows({ ...("height" in rows && { height: rows.height }), ...("cantSplit" in rows && { cantSplit: rows.cantSplit }) })] : []),
      ...("header" in rows && Boolean(rows.header) !== Boolean(row.header) ? [toggleHeaderRow] : []),
      ...(inCells.length ? (whole ? onWholeTable(...inCells) : inCells) : []),
    ];
    if (commands.length) run(editor, batch(...commands));
    close();
  };
  const toggleEdge = (edge: Edge) => {
    const current = bordersNow[edge];
    const same = isLine(current) && current.style === line.style && current.size === line.size && current.color === line.color;
    setBorders({ ...borders, [edge]: same || !isLine(line) ? null : line });
  };
  const setEdges = (edges: Edge[], value: Border | null) => setBorders({ ...borders, ...Object.fromEntries(EDGES.map((edge) => [edge, edges.includes(edge) ? value : null])) });
  const scopeField = (
    <Select inline label={t("insert.table.scope")} value={scope} onChange={(value) => setScope(value)}
      options={[{ value: "all", label: t("insert.table.allCells") }, { value: "selection", label: t("insert.table.selection") }]} />
  );

  return (
    <Dialog title={t("insert.table.title")} width={560} onClose={close} onSubmit={apply} footer={<>
      <Button onClick={close}>{t("common.cancel")}</Button>
      <Button variant="primary" type="submit">{t("common.apply")}</Button>
    </>}>
      <Tabs label={t("insert.table.tabs")} value={tab} onChange={(id) => setTab(id)}
        items={(["table", "rows", "cells", "borders"] as const).map((id) => ({ id, label: t(`insert.table.${id}`) }))} />
      <div className="fx-tab" role="tabpanel">
        {tab === "table" && (
          <>
            <Styles parts={parts} value={style ?? table.styleId} look={look} onChange={setStyle} />
            <Group title={t("insert.table.look")}>
              <Row columns={3}>
                {REGIONS.map((region) => (
                  <Checkbox key={region} checked={look.includes(region)} onChange={(on) => setLook(on ? [...look, region] : look.filter((item) => item !== region))}>
                    {t(`insert.look.${region}`)}
                  </Checkbox>
                ))}
              </Row>
            </Group>
            <Row>
              <Select label={t("insert.table.width")} value={width.type} options={[
                { value: "auto", label: t("insert.table.auto") }, { value: "dxa", label: t("insert.table.exact") }, { value: "pct", label: t("insert.table.percent") },
              ]} onChange={(type) => setGeneral({ ...general, width: { type, value: type === "pct" ? 5000 : type === "dxa" ? total || 9000 : 0 } })} />
              {width.type === "dxa" ? <LengthField label={t("insert.table.exact")} value={width.value} min={200} max={31680} onChange={(value) => setGeneral({ ...general, width: { type: "dxa", value } })} />
                : width.type === "pct" ? <NumberField label={t("insert.table.percent")} unit="%" value={width.value / 50} min={5} max={100} precision={0} step={5} onChange={(value) => setGeneral({ ...general, width: { type: "pct", value: value * 50 } })} />
                : <span />}
              <Select label={t("insert.table.align")} value={now.align ?? "left"} onChange={(align) => setGeneral({ ...general, align })}
                options={(["left", "center", "right"] as const).map((value) => ({ value, label: t(`insert.h.${value}`) }))} />
              <LengthField label={t("insert.table.indent")} value={now.indent ?? 0} min={-2880} max={14400} disabled={Boolean(now.align && now.align !== "left")} onChange={(indent) => setGeneral({ ...general, indent })} />
            </Row>
          </>
        )}
        {tab === "rows" && (
          <>
            <Group title={t("insert.table.selectedCols")}>
              <Row>
                <LengthField label={t("insert.table.colWidth")} value={column === "even" ? null : column ?? info.columnWidth} min={100} max={31680} onChange={setColumn} />
              </Row>
              {info.cols > 1 && <Checkbox checked={column === "even"} onChange={(on) => setColumn(on ? "even" : null)}>{t("insert.table.distribute")}</Checkbox>}
            </Group>
            <Group title={t("insert.table.selectedRows")}>
              <Row>
                <Select label={t("insert.table.rule")} value={rowNow.height?.rule ?? "auto"} options={(["auto", "atLeast", "exact"] as const).map((value) => ({ value, label: t(`insert.rule.${value}`) }))}
                  onChange={(rule) => setRowAttrs({ ...rows, height: rule === "auto" ? null : { value: rowNow.height?.value ?? 400, rule } })} />
                <LengthField label={t("insert.table.rowHeight")} value={rowNow.height?.value ?? null} min={20} max={31680}
                  onChange={(value) => setRowAttrs({ ...rows, height: { value, rule: rowNow.height && rowNow.height.rule !== "auto" ? rowNow.height.rule : "atLeast" } })} />
              </Row>
              <Checkbox checked={Boolean(rowNow.header)} onChange={(on) => setRowAttrs({ ...rows, header: on || null })}>{t("insert.table.header")}</Checkbox>
              <Checkbox checked={!rowNow.cantSplit} onChange={(on) => setRowAttrs({ ...rows, cantSplit: on ? null : true })}>{t("insert.table.split")}</Checkbox>
            </Group>
          </>
        )}
        {tab === "cells" && (
          <>
            {scopeField}
            <Select inline label={t("insert.table.vAlign")} value={cells.vAlign ?? cell.vAlign ?? "top"} onChange={(vAlign) => setCellAttrs({ ...cells, vAlign })}
              options={(["top", "center", "bottom"] as const).map((value) => ({ value, label: t(`insert.v.${value}`) }))} />
            <Group title={t("insert.table.margins")}>
              <Row>
                {SIDES.map((side) => (
                  <LengthField key={side} label={t(`shared.side.${side}`)} value={marginsNow[side]} min={0} max={2880} onChange={(value) => setMargins({ ...margins, [side]: value })} />
                ))}
              </Row>
            </Group>
          </>
        )}
        {tab === "borders" && (
          <>
            {scopeField}
            <LineFields value={line} onChange={setLine} />
            <div className="fx-borders">
              <div className="fx-border-box" role="group" aria-label={t("insert.table.where")}>
                <div>{Array.from({ length: 4 }, (_, index) => <i key={index} />)}</div>
                {EDGES.map((edge, index) => (
                  <button key={edge} type="button" aria-label={t(`shared.side.${edge}`)} data-tip={t(`shared.side.${edge}`)} aria-pressed={isLine(bordersNow[edge])}
                    data-dir={index < 3 ? "h" : "v"} onClick={() => toggleEdge(edge)}
                    style={{ [index < 3 ? "top" : "left"]: index < 3 ? [14, 52, 90][index] : [14, 64, 114][index - 3], "--line": lineCss(bordersNow[edge]) } as CSSProperties} />
                ))}
              </div>
              <div className="fx-stack" style={{ gap: 12 }}>
                <div className="fx-actions">
                  <Button onClick={() => setEdges(EDGES, isLine(line) ? line : null)}>{t("shared.side.all")}</Button>
                  <Button onClick={() => setEdges(["top", "bottom", "left", "right"], isLine(line) ? line : null)}>{t("shared.side.box")}</Button>
                  <Button onClick={() => setEdges([], null)}>{t("insert.table.noBorders")}</Button>
                </div>
                <ColorField inline empty="none" label={t("insert.table.shading")} value={"shading" in cells ? cells.shading : cell.shading} onChange={(shading) => setCellAttrs({ ...cells, shading })} />
              </div>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** The styles of the document plus the built-in ones for tables, which are added on their first use. */
const sheetWith = (parts: DocumentParts): DocumentParts["styles"] => {
  const known = new Set(Object.values(parts.styles.styles).filter((style) => style.type === "table").map((style) => style.name.toLowerCase()));
  const extra = Object.values(BUILT_IN_STYLES).filter((style) => style.type === "table" && !known.has(style.name.toLowerCase()));
  return extra.length ? { ...parts.styles, styles: { ...parts.styles.styles, ...Object.fromEntries(extra.map((style) => [style.id, style])) } } : parts.styles;
};
const sample = (styleId: string, look: TableRegion[]): NodeJson => ({
  type: "doc", content: [{
    type: "table", attrs: { styleId, look, grid: [900, 900, 900, 900], layout: "fixed", width: { type: "dxa", value: 3600 } },
    content: Array.from({ length: 5 }, (_, row) => ({
      type: "tableRow", content: Array.from({ length: 4 }, (_unused, col) => ({
        type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: row && col ? "00" : "Aa" }] }],
      })),
    })),
  }],
});
function Styles({ parts, value, look, onChange }: { parts: DocumentParts; value: string | null; look: TableRegion[]; onChange(id: string): void }) {
  const all = useMemo(() => ({ ...parts, styles: sheetWith(parts) }), [parts]);
  const styles = useMemo(() => Object.values(all.styles.styles).filter((style) => style.type === "table" && !style.hidden && style.name.toLowerCase() !== "normal table"), [all]);
  const docs = useMemo(() => new Map(styles.map((style) => [style.id, sample(style.id, look)])), [styles, look]);
  const active = styles.some((style) => style.id === value) ? value : styles[0]?.id;
  return (
    <Group title={t("insert.table.style")}>
      <div className="fx-styles" role="radiogroup" aria-label={t("insert.table.style")}
        onKeyDown={(event) => {
          const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 4, ArrowUp: -4 }[event.key];
          const next = step ? styles[styles.findIndex((style) => style.id === active) + step] : undefined;
          if (!next) return;
          event.preventDefault();
          onChange(next.id);
          (event.currentTarget.children[styles.indexOf(next)] as HTMLElement).focus();
        }}>
        {styles.map((style) => (
          <button key={style.id} type="button" role="radio" aria-checked={style.id === value} tabIndex={style.id === active ? 0 : -1} onClick={() => onChange(style.id)} data-tip={styleName(style)}>
            <DocPreview doc={docs.get(style.id)!} parts={all} zoom={0.5} />
            <span>{styleName(style)}</span>
          </button>
        ))}
      </div>
    </Group>
  );
}
