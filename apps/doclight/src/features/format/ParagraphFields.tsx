/** Paragraph formatting in sections, for the paragraph dialog and the styles. */
import { useState, type CSSProperties } from "react";
import { t } from "@/app/i18n";
import type { ParagraphPatch } from "@/editor/core";
import type { Border, ParagraphProps, TabStop } from "@/model/document";
import { Button, Checkbox, IconButton, NumberField, Select } from "@/ui";
import { ColorField, LengthField, LineFields, Row, isLine, lineCss } from "../shared/controls";
import "./format.css";
import "./messages";
import type { FieldsProps } from "./RunFields";

export type ParagraphFieldsProps = FieldsProps<ParagraphProps, ParagraphPatch>;
const LINES = { single: 240, "1.15": 276, "1.5": 360, double: 480 } as const;
type LineKind = keyof typeof LINES | "multiple" | "exact" | "atLeast";

export function SpacingFields({ value, mixed, onChange }: ParagraphFieldsProps) {
  const of = (key: "indentLeft" | "indentRight" | "spaceBefore" | "spaceAfter") => (mixed?.has(key) ? null : value[key] ?? 0);
  const line = value.line ?? { value: 240, rule: "auto" as const };
  const [custom, setCustom] = useState(false);
  const kind: LineKind = line.rule !== "auto" ? line.rule
    : (!custom && (Object.keys(LINES) as (keyof typeof LINES)[]).find((id) => LINES[id] === line.value)) || "multiple";
  const first = value.firstLine ?? 0;
  const special = mixed?.has("firstLine") ? null : first > 0 ? "first" : first < 0 ? "hanging" : "none";
  return (
    <>
      <Row>
        <Select label={t("format.p.align")} value={mixed?.has("align") ? null : value.align ?? "left"} onChange={(align) => onChange({ align })}
          options={(["left", "center", "right", "justify"] as const).map((id) => ({ value: id, label: t(`format.a.${id}`) }))} />
        <Select label={t("format.p.level")} value={mixed?.has("outlineLevel") ? null : (value.outlineLevel ?? 9) > 8 ? "" : String(value.outlineLevel)}
          options={[{ value: "", label: t("format.p.body") }, ...Array.from({ length: 9 }, (_, level) => ({ value: String(level), label: t("format.p.levelN", { level: level + 1 }) }))]}
          onChange={(level) => onChange({ outlineLevel: level === "" ? null : Number(level) })} />
        <LengthField label={t("format.p.indentLeft")} value={of("indentLeft")} min={-7200} max={31680} onChange={(indentLeft) => onChange({ indentLeft })} />
        <LengthField label={t("format.p.indentRight")} value={of("indentRight")} min={-7200} max={31680} onChange={(indentRight) => onChange({ indentRight })} />
        <Select label={t("format.p.special")} value={special} options={(["none", "first", "hanging"] as const).map((id) => ({ value: id, label: t(`format.s.${id}`) }))}
          onChange={(id) => onChange({ firstLine: id === "none" ? 0 : (id === "first" ? 1 : -1) * (Math.abs(first) || 709) })} />
        <LengthField label={t("format.p.by")} value={special === "none" || special === null ? null : Math.abs(first)} disabled={special === "none"} min={0} max={14400}
          onChange={(by) => onChange({ firstLine: special === "hanging" ? -by : by })} />
        <LengthField points label={t("format.p.before")} value={of("spaceBefore")} min={0} max={31680} onChange={(spaceBefore) => onChange({ spaceBefore })} />
        <LengthField points label={t("format.p.after")} value={of("spaceAfter")} min={0} max={31680} onChange={(spaceAfter) => onChange({ spaceAfter })} />
        <Select label={t("format.p.line")} value={mixed?.has("line") ? null : kind}
          options={(["single", "1.15", "1.5", "double", "multiple", "exact", "atLeast"] as const).map((id) => ({ value: id, label: t(`format.l.${id}`) }))}
          onChange={(id) => {
            setCustom(id === "multiple");
            onChange({ line: id === "exact" || id === "atLeast" ? { rule: id, value: line.rule === "auto" ? 280 : line.value }
              : id === "multiple" ? { rule: "auto", value: line.rule === "auto" ? line.value : 720 } : { rule: "auto", value: LINES[id] } });
          }} />
        {line.rule === "auto"
          ? <NumberField label={t("format.p.lineAt")} value={mixed?.has("line") ? null : line.value / 240} disabled={kind !== "multiple"} min={0.25} max={20} step={0.05} onChange={(lines) => onChange({ line: { rule: "auto", value: Math.round(lines * 240) } })} />
          : <LengthField points label={t("format.p.lineAt")} value={line.value} min={14} max={31680} onChange={(size) => onChange({ line: { rule: line.rule, value: size } })} />}
      </Row>
      <Check {...{ value, mixed, onChange }} name="contextualSpacing" label={t("format.p.contextual")} />
    </>
  );
}

type Flag = "contextualSpacing" | "keepNext" | "keepLines" | "pageBreakBefore" | "widowControl";
const Check = ({ value, mixed, onChange, name, label }: ParagraphFieldsProps & { name: Flag; label: string }) => (
  <Checkbox checked={mixed?.has(name) ? "mixed" : value[name] ?? name === "widowControl"} onChange={(on) => onChange({ [name]: on })}>{label}</Checkbox>
);
export const FlowFields = (props: ParagraphFieldsProps) => (
  <>
    <Check {...props} name="widowControl" label={t("format.p.widow")} />
    <Check {...props} name="keepNext" label={t("format.p.keepNext")} />
    <Check {...props} name="keepLines" label={t("format.p.keepLines")} />
    <Check {...props} name="pageBreakBefore" label={t("format.p.breakBefore")} />
  </>
);

const ALIGNS = ["left", "center", "right", "decimal", "bar"] as const;
const LEADERS = ["none", "dot", "hyphen", "underscore", "middleDot"] as const;
/** The whole list of tab stops in effect. The caller works out what differs from the style. */
export function TabFields({ stops, onChange }: { stops: TabStop[]; onChange(stops: TabStop[]): void }) {
  const change = (index: number, patch: Partial<TabStop>) => onChange(stops.map((stop, at) => (at === index ? { ...stop, ...patch } : stop)));
  return (
    <>
      {stops.length === 0 ? <p className="ui-note">{t("format.p.noStops")}</p> : (
        <div className="fx-stops">
          <b>{t("format.p.stopPos")}</b><b>{t("format.p.stopAlign")}</b><b>{t("format.p.stopLeader")}</b><span />
          {stops.map((stop, index) => (
            <div key={index} role="group" aria-label={`${t("format.p.stops")} ${index + 1}`}>
              <LengthField aria-label={t("format.p.stopPos")} value={stop.pos} min={0} max={31680} onChange={(pos) => change(index, { pos })} />
              <Select aria-label={t("format.p.stopAlign")} value={stop.align as (typeof ALIGNS)[number]} options={ALIGNS.map((id) => ({ value: id, label: t(`format.t.${id}`) }))} onChange={(align) => change(index, { align })} />
              <Select aria-label={t("format.p.stopLeader")} value={stop.leader ?? "none"} options={LEADERS.map((id) => ({ value: id, label: t(`format.ld.${id}`) }))}
                onChange={(leader) => change(index, { leader: leader === "none" ? undefined : leader })} />
              <IconButton icon="x" label={t("format.p.removeStop")} onClick={() => onChange(stops.filter((_, at) => at !== index))} />
            </div>
          ))}
        </div>
      )}
      <div><Button icon="plus" onClick={() => onChange([...stops, { pos: (stops.at(-1)?.pos ?? 0) + 1418, align: "left" }])}>{t("format.p.addStop")}</Button></div>
    </>
  );
}

const SIDES = ["top", "between", "bottom", "left", "right"] as const;
type Side = (typeof SIDES)[number];
const NIL: Border = { style: "nil", size: 0, color: "auto" };
export function BorderFields({ value, onChange }: ParagraphFieldsProps) {
  const [line, setLine] = useState<Border>(() => SIDES.map((side) => value.borders?.[side]).find(isLine) ?? { style: "single", size: 4, color: "auto" });
  const set = (sides: readonly Side[], border: Border) =>
    onChange({ borders: { ...value.borders, ...Object.fromEntries(sides.map((side) => [side, isLine(border) ? { space: side === "left" || side === "right" ? 4 : 1, ...border } : NIL])) } });
  const toggle = (side: Side) => {
    const now = value.borders?.[side];
    const same = isLine(now) && now.style === line.style && now.size === line.size && now.color === line.color;
    set([side], same ? NIL : line);
  };
  const place: Record<Side, CSSProperties> = { top: { top: 14 }, between: { top: 52 }, bottom: { top: 90 }, left: { left: 14 }, right: { left: 114 } };
  return (
    <>
      <LineFields value={line} onChange={setLine} allowNone={false} />
      <div className="fx-borders">
        <div className="fx-border-box" role="group" aria-label={t("shared.borders")}>
          <div>{Array.from({ length: 4 }, (_, index) => <i key={index} />)}</div>
          {SIDES.map((side) => (
            <button key={side} type="button" aria-label={t(`shared.side.${side}`)} data-tip={t(`shared.side.${side}`)} aria-pressed={isLine(value.borders?.[side])}
              data-dir={side === "left" || side === "right" ? "v" : "h"} onClick={() => toggle(side)} style={{ ...place[side], "--line": lineCss(value.borders?.[side]) } as CSSProperties} />
          ))}
        </div>
        <div className="fx-stack" style={{ gap: 12 }}>
          <div className="fx-actions">
            <Button onClick={() => set(["top", "bottom", "left", "right"], line)}>{t("shared.side.box")}</Button>
            <Button onClick={() => set(SIDES, NIL)}>{t("format.p.noBorders")}</Button>
          </div>
          <ColorField inline empty="none" label={t("format.p.shading")} value={value.shading && value.shading !== "auto" ? value.shading : null} onChange={(shading) => onChange({ shading: shading ?? "auto" })} />
        </div>
      </div>
    </>
  );
}
