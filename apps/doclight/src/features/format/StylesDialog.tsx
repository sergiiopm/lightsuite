import { useMemo, useState } from "react";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { styleName } from "@/app/style-names";
import { getFormatting, getParts, getResolver, mergeStyle, run, selectionStyle } from "./core";
import { inkCss } from "@/editor/core";
import type { NodeJson, Style, StyleSheet } from "@/model/document";
import { Button, Checkbox, Dialog, Select, TextField } from "@/ui";
import { DocPreview } from "../shared/DocPreview";
import { ListBox } from "../shared/ListBox";
import { Row, Tabs } from "../shared/controls";
import "../insert/insert.css";
import { BorderFields, FlowFields, SpacingFields, TabFields } from "./ParagraphFields";
import { RunFields } from "./RunFields";
import "./format.css";
import { comesFrom, editParagraph, editRun, freeId, freeName, isBuiltIn, saveStyles, settleIds, withDraft, type Draft } from "./styles";
import { ownTabs } from "./tabs";

export interface StylesProps { create?: boolean; style?: string }
type Tab = "general" | "font" | "spacing" | "stops" | "borders";

function added(sheet: StyleSheet, from: Partial<Style> | null): Draft {
  const name = freeName(sheet, t("format.st.newName"));
  const id = freeId(sheet, name);
  return { [id]: { id, name, type: "paragraph", basedOn: sheet.defaultParagraphStyle, next: id, quick: true, run: {}, paragraph: {}, ...from } };
}

export default function StylesDialog({ editor, props, close }: PanelProps<StylesProps | undefined>) {
  const parts = getParts(editor.state);
  const [draft, setDraft] = useState<Draft>(() => (props?.create ? added(parts.styles, null) : {}));
  const sheet = useMemo(() => withDraft(parts.styles, draft), [parts, draft]);
  const [id, setId] = useState(() => (props?.create ? Object.keys(draft)[0] : props?.style ?? getFormatting(editor.state).paragraphStyle ?? sheet.defaultParagraphStyle));
  const [tab, setTab] = useState<Tab>("general");
  const [query, setQuery] = useState("");
  const [use, setUse] = useState(Boolean(props?.create));
  const resolver = useMemo(() => getResolver({ ...parts, styles: sheet }), [parts, sheet]);
  const list = useMemo(() => Object.values(sheet.styles).filter((style) => !style.hidden && (style.type === "paragraph" || style.type === "character"))
    .map((style) => ({ style, name: styleName(style) })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), [sheet]);
  const wanted = query.trim().toLocaleLowerCase();
  const shown = wanted ? list.filter(({ name }) => name.toLocaleLowerCase().includes(wanted)) : list;
  const style = sheet.styles[id] ?? list[0].style;
  const change = (next: Style) => setDraft((before) => ({ ...before, [next.id]: next }));

  const add = (from: Partial<Style> | null) => {
    const next = added(sheet, from);
    setDraft({ ...draft, ...next });
    setId(Object.keys(next)[0]);
    setTab("general");
  };

  const isParagraph = style.type === "paragraph";
  const resolved = resolver.style(style.id);
  const effective = mergeStyle(sheet.defaults, resolved);
  const name = style.name.trim().toLowerCase();
  const error = !name ? t("format.st.empty") : Object.values(sheet.styles).some((other) => other.id !== style.id && other.name.trim().toLowerCase() === name) ? t("format.st.exists") : undefined;
  const builtIn = isBuiltIn(style);
  const sample = useMemo((): NodeJson => ({
    type: "doc", content: isParagraph ? [{ type: "paragraph", attrs: { styleId: style.id, numbering: null, pageBreakBefore: null }, content: [{ type: "text", text: t("format.p.sample") }] }]
      : [{ type: "paragraph", content: [{ type: "text", text: t("format.font.sample"), marks: [{ type: "charStyle", attrs: { styleId: style.id } }] }] }],
  }), [style.id, isParagraph]);
  const previewParts = useMemo(() => ({ ...parts, styles: sheet }), [parts, sheet]);

  const save = () => {
    if (error) return setTab("general");
    const settled = settleIds(parts.styles, draft);
    run(editor, saveStyles(settled.draft, use ? settled.idOf(style.id) : undefined));
    close();
  };
  const tabs = ["general", "font", ...(isParagraph ? (["spacing", "stops", "borders"] as const) : [])] as Tab[];
  const active = tabs.includes(tab) ? tab : "general";
  const paragraph = { value: effective.paragraph, onChange: (patch: Parameters<typeof editParagraph>[1]) => change(editParagraph(style, patch)) };
  return (
    <Dialog title={t("format.st.title")} width={800} onClose={close} onSubmit={save} footer={<>
      <Button onClick={() => add(null)}>{t("format.st.new")}</Button>
      <Button onClick={() => add(selectionStyle(editor.state))}>{t("format.st.fromSelection")}</Button>
      {!builtIn && <Button onClick={() => { setDraft({ ...draft, [style.id]: null }); setId(style.basedOn ?? sheet.defaultParagraphStyle); }}>{t("common.delete")}</Button>}
      <span className="fx-split" />
      <Checkbox checked={use} onChange={setUse}>{t("format.st.apply")}</Checkbox>
      <Button onClick={close}>{t("common.cancel")}</Button>
      <Button variant="primary" type="submit" disabled={Boolean(error)}>{t("common.save")}</Button>
    </>}>
      <div className="fx-manager">
        <div>
          <TextField value={query} onChange={setQuery} placeholder={t("format.st.search")} aria-label={t("format.st.search")} data-autofocus={(style && builtIn) || undefined} />
          <ListBox label={t("format.st.title")} height={452} value={style.id} onChange={setId} empty={t("common.noResults")}
            items={shown.map(({ style: item, name: label }) => {
              const { run: look } = resolver.style(item.id);
              return { id: item.id, label, style: { fontFamily: look.font, fontWeight: look.bold ? 700 : 400, fontStyle: look.italic ? "italic" : undefined, color: look.color && look.color !== "auto" ? inkCss(look.color, "inherit") : undefined } };
            })} />
        </div>
        <div>
          <DocPreview doc={sample} parts={previewParts} zoom={0.75} padding="14px 20px" className="fx-style-sample" />
          <Tabs label={styleName(style)} value={active} onChange={(next) => setTab(next)} items={tabs.map((item) => ({ id: item, label: item === "stops" ? t("format.p.stops") : t(`format.st.${item as "general"}`) }))} />
          <div className="fx-tab" role="tabpanel">
            {active === "general" && (
              <>
                <TextField label={t("format.st.name")} value={builtIn ? styleName(style) : style.name} disabled={builtIn} error={error} onChange={(value) => change({ ...style, name: value })} data-autofocus={!builtIn || undefined} />
                <Row>
                  <Select label={t("format.st.kind")} value={style.type} disabled={Boolean(parts.styles.styles[style.id])} onChange={(type) => change({ ...style, type, basedOn: type === "character" ? undefined : sheet.defaultParagraphStyle })}
                    options={(["paragraph", "character"] as const).map((value) => ({ value, label: t(`format.st.${value}`) })) as { value: Style["type"]; label: string }[]} />
                  <Select label={t("format.st.based")} value={style.basedOn ?? ""} onChange={(basedOn) => change({ ...style, basedOn: basedOn || undefined })}
                    options={[{ value: "", label: t("format.st.nothing") }, ...list.filter(({ style: other }) => other.type === style.type && !comesFrom(sheet, other.id, style.id)).map(({ style: other, name: label }) => ({ value: other.id, label }))]} />
                  {isParagraph && <Select label={t("format.st.next")} value={style.next ?? style.id} onChange={(next) => change({ ...style, next })}
                    options={list.filter(({ style: other }) => other.type === "paragraph").map(({ style: other, name: label }) => ({ value: other.id, label }))} />}
                </Row>
                <Checkbox checked={Boolean(style.quick)} onChange={(quick) => change({ ...style, quick })}>{t("format.st.quick")}</Checkbox>
                {isParagraph && <FlowFields {...paragraph} />}
                <div className="fx-actions">
                  <Button onClick={() => { const taken = selectionStyle(editor.state); change({ ...style, run: { ...style.run, ...taken.run }, ...(isParagraph && { paragraph: { ...style.paragraph, ...taken.paragraph } }) }); }}>{t("format.st.update")}</Button>
                  <Button onClick={() => change({ ...style, run: {}, paragraph: {} })}>{t("format.st.reset")}</Button>
                </div>
              </>
            )}
            {active === "font" && <RunFields value={effective.run} onChange={(patch) => change(editRun(style, patch))} />}
            {active === "spacing" && <SpacingFields {...paragraph} />}
            {active === "stops" && <TabFields stops={effective.paragraph.tabs ?? []} onChange={(stops) => paragraph.onChange({ tabs: ownTabs(stops, resolver.style(style.basedOn).paragraph.tabs) })} />}
            {active === "borders" && <BorderFields {...paragraph} />}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
