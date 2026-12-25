import { useState } from "react";
import { getLanguage, t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { currentSection, getParts, run } from "@/editor/core";
import type { Section } from "@/model/document";
import { Button, Checkbox, Dialog, NumberField, Select } from "@/ui";
import { Group, LengthField, Row, Tabs } from "../shared/controls";
import { fromTwips } from "../shared/units";
import { useSettings } from "../settings/store";
import "./messages";
import "./page.css";
import { MARGINS, PAPERS, applySetup, marginsOf, mergeSection, paperOf, turn, type PagePatch, type Paper, type Scope } from "./setup";

type Tab = "paper" | "columns" | "section";
export interface PageProps { tab?: Tab }
const FORMATS = ["decimal", "lowerRoman", "upperRoman", "lowerLetter", "upperLetter"] as const;

export default function PageDialog({ editor, props, close }: PanelProps<PageProps | undefined>) {
  const { sections, settings } = getParts(editor.state);
  const [before] = useState(() => currentSection(editor.state)!);
  const several = Object.keys(sections).length > 1;
  const [tab, setTab] = useState<Tab>(props?.tab ?? "paper");
  const [patch, setPatch] = useState<PagePatch>({});
  const [scope, setScope] = useState<Scope>(several ? "current" : "all");
  const { unit } = useSettings();
  const now = mergeSection(before, patch);
  const { page, margins, columns } = now;
  const change = (next: PagePatch) => setPatch((old) => ({ ...old, ...next }));
  const margin = (side: keyof Section["margins"], value: number) => change({ margins: { ...patch.margins, [side]: value } });
  const landscape = page.orientation === "landscape";
  const available = page.width - margins.left - margins.right - margins.gutter;
  const columnWidth = Math.floor((available - columns.space * (columns.count - 1)) / columns.count);
  const tight = columnWidth < 700 || page.height - Math.abs(margins.top) - Math.abs(margins.bottom) < 700;
  const canSplit = editor.state.selection.$from.depth === 1;
  const length = (twips: number) => `${fromTwips(twips, unit).toLocaleString(getLanguage())} ${unit}`;
  const isFirst = Object.keys(sections).length === 1 || firstSectionId(editor.state) === before.id;

  const setPaper = (name: Paper) => {
    const [short, long] = PAPERS[name];
    change({ page: { width: landscape ? long : short, height: landscape ? short : long, orientation: page.orientation } });
  };
  const apply = () => {
    if (tight) return;
    if (Object.keys(patch).length || scope === "onward") run(editor, applySetup(patch, scope));
    close();
  };
  return (
    <Dialog title={t("page.title")} width={640} onClose={close} onSubmit={apply} footer={<>
      <Select inline label={t("page.scope")} value={scope} onChange={(value) => setScope(value)} options={[
        { value: "all", label: t("page.all") }, ...(several ? [{ value: "current" as const, label: t("page.current") }] : []), ...(canSplit ? [{ value: "onward" as const, label: t("page.onward") }] : []),
      ] as { value: Scope; label: string }[]} />
      <span className="fx-split" />
      <Button onClick={close}>{t("common.cancel")}</Button>
      <Button variant="primary" type="submit" disabled={tight}>{t("common.apply")}</Button>
    </>}>
      <Tabs label={t("page.tabs")} value={tab} onChange={(id) => setTab(id)} items={(["paper", "columns", "section"] as const).map((id) => ({ id, label: t(`page.${id}`) }))} />
      <div className="fx-page">
        <div className="fx-tab" role="tabpanel" style={{ minHeight: 400 }}>
          {tab === "paper" && (
            <>
              <Row>
                <Select label={t("page.size")} value={paperOf(page) ?? "custom"} onChange={(name) => { if (name !== "custom") setPaper(name as Paper); }}
                  options={[...(Object.keys(PAPERS) as string[]).map((name) => ({ value: name, label: name })), ...(paperOf(page) ? [] : [{ value: "custom", label: t("page.custom") }])]} />
                <Select label={t("page.orientation")} value={page.orientation} options={(["portrait", "landscape"] as const).map((value) => ({ value, label: t(`page.${value}`) }))}
                  onChange={(value) => { if (value !== page.orientation) change(turn(page, margins)); }} />
                <LengthField label={t("page.width")} value={page.width} min={1440} max={31680} onChange={(width) => change({ page: { width, height: page.height, orientation: width > page.height ? "landscape" : "portrait" } })} />
                <LengthField label={t("page.height")} value={page.height} min={1440} max={31680} onChange={(height) => change({ page: { width: page.width, height, orientation: page.width > height ? "landscape" : "portrait" } })} />
              </Row>
              <Group title={t("page.margins")}>
                <Select aria-label={t("page.preset")} value={marginsOf(margins)} onChange={(name) => { if (name !== "custom") change({ margins: { ...patch.margins, ...MARGINS[name] } }); }}
                  options={(["normal", "narrow", "wide", ...(marginsOf(margins) === "custom" ? ["custom" as const] : [])] as const).map((value) => ({ value, label: t(`page.m.${value}`) }))} />
                <Row>
                  {(["top", "bottom", "left", "right"] as const).map((side) => <LengthField key={side} label={t(`page.${side}`)} value={margins[side]} min={0} max={14400} onChange={(value) => margin(side, value)} />)}
                  {(["header", "footer"] as const).map((side) => <LengthField key={side} label={t(`page.${side}`)} value={margins[side]} min={0} max={7200} onChange={(value) => margin(side, value)} />)}
                  <LengthField label={t("page.gutter")} value={margins.gutter} min={0} max={7200} onChange={(value) => margin("gutter", value)} />
                </Row>
              </Group>
            </>
          )}
          {tab === "columns" && (
            <>
              <NumberField inline label={t("page.count")} value={columns.count} min={1} max={6} precision={0} onChange={(count) => change({ columns: { ...patch.columns, count } })} />
              <LengthField inline label={t("page.space")} value={columns.space} min={0} max={7200} disabled={columns.count < 2} onChange={(space) => change({ columns: { ...patch.columns, space } })} />
              <Checkbox checked={columns.separator} disabled={columns.count < 2} onChange={(separator) => change({ columns: { ...patch.columns, separator } })}>{t("page.separator")}</Checkbox>
              {!tight && !columns.widths && <p className="ui-note">{t("page.columnWidth", { width: length(columnWidth) })}</p>}
            </>
          )}
          {tab === "section" && (
            <>
              {(!isFirst || scope === "onward") && (
                <Select label={t("page.start")} value={now.type} onChange={(type) => change({ type })}
                  options={(["nextPage", "continuous", "evenPage", "oddPage", "nextColumn"] as const).map((value) => ({ value, label: t(`page.s.${value}`) }))} />
              )}
              <Checkbox checked={now.titlePage} onChange={(titlePage) => change({ titlePage })}>{t("page.first")}</Checkbox>
              <Checkbox checked={patch.evenAndOdd ?? settings.evenAndOddHeaders} onChange={(evenAndOdd) => change({ evenAndOdd })}>{t("page.even")}</Checkbox>
              {!isFirst && scope !== "all" && (Object.keys(before.headers).length > 0 || Object.keys(before.footers).length > 0) && (
                <Checkbox checked={Boolean(patch.link)} onChange={(link) => change({ link })}>{t("page.link")}</Checkbox>
              )}
              <Group title={t("page.numbers")}>
                <Row>
                  <Select label={t("page.format")} value={(now.pageNumbers?.format ?? "decimal") as (typeof FORMATS)[number]} options={FORMATS.map((value) => ({ value, label: t(`page.n.${value}`) }))}
                    onChange={(format) => change({ pageNumbers: { ...now.pageNumbers, format } })} />
                  <NumberField label={t("page.startAt")} value={now.pageNumbers?.start ?? null} min={0} max={99999} precision={0} onChange={(start) => change({ pageNumbers: { ...now.pageNumbers, start } })} />
                </Row>
                <Checkbox checked={now.pageNumbers?.start === undefined} onChange={(on) => change({ pageNumbers: { format: now.pageNumbers?.format, ...(!on && { start: 1 }) } })}>{t("page.continue")}</Checkbox>
              </Group>
            </>
          )}
          {tight && <p className="ui-note" data-error role="alert">{t("page.tooTight")}</p>}
        </div>
        <Sheet section={now} />
      </div>
    </Dialog>
  );
}

function firstSectionId(state: PanelProps["editor"]["state"]): string {
  for (let index = 0; index < state.doc.childCount; index += 1) {
    const id = state.doc.child(index).attrs.sectionId as string | null | undefined;
    if (id) return id;
  }
  return getParts(state).finalSectionId;
}

/** The page to scale, with the area of the text. */
function Sheet({ section: { page, margins, columns } }: { section: Section }) {
  const scale = Math.min(168 / page.width, 220 / page.height);
  const px = (twips: number) => Math.max(0, twips * scale);
  return (
    <div className="fx-sheet" role="img" aria-label={t("page.preview")}>
      <div style={{
        width: px(page.width), height: px(page.height), padding: `${px(Math.abs(margins.top))}px ${px(margins.right)}px ${px(Math.abs(margins.bottom))}px ${px(margins.left + margins.gutter)}px`,
        gap: columns.widths ? 0 : px(columns.space),
      }}>
        {Array.from({ length: columns.count }, (_, index) => {
          const own = columns.widths?.[index];
          const gap = columns.widths ? columns.widths[index - 1]?.space ?? 0 : columns.space;
          return <i key={index} data-line={(columns.separator && index > 0) || undefined}
            style={{ "--gap": `${px(gap) / 2}px`, ...(own && { flex: `${own.width} 1 0`, marginLeft: px(gap) }) } as React.CSSProperties} />;
        })}
      </div>
    </div>
  );
}
