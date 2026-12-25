import { useMemo, useState } from "react";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import {
  batch, getFormatting, getParts, getResolver, run, setParagraph, setPart, type Command,
} from "@/editor/core";
import { selectedParagraphs, type ParagraphPatch } from "@/editor/core/commands/util";
import type { NodeJson, ParagraphProps } from "@/model/document";
import { Button, Dialog } from "@/ui";
import { DocPreview } from "../shared/DocPreview";
import { LengthField, Tabs } from "../shared/controls";
import { patched } from "./FontDialog";
import { BorderFields, FlowFields, SpacingFields, TabFields } from "./ParagraphFields";
import "../insert/insert.css";
import { ownTabs } from "./tabs";

type Tab = "spacing" | "stops" | "flow" | "borders";
export interface ParagraphDialogProps { tab?: Tab }

export default function ParagraphDialog({ editor, props, close }: PanelProps<ParagraphDialogProps | undefined>) {
  const parts = getParts(editor.state);
  const [now] = useState(() => getFormatting(editor.state));
  const [tab, setTab] = useState<Tab>(props?.tab ?? "spacing");
  const [patch, setPatch] = useState<ParagraphPatch>({});
  const [defaultStop, setDefaultStop] = useState(parts.settings.defaultTabStop);
  const value = patched<ParagraphProps>(now.paragraph, patch);
  const mixed = new Set([...now.mixedParagraph].filter((key) => !(key in patch)));
  const fields = { value, mixed, onChange: (next: ParagraphPatch) => setPatch((before) => ({ ...before, ...next })) };

  const sample = useMemo((): NodeJson => {
    const { attrs } = selectedParagraphs(editor.state)[0]?.node ?? { attrs: {} };
    const beside = (): NodeJson => ({ type: "paragraph", content: [{ type: "text", text: t("format.p.neighbour"), marks: [{ type: "color", attrs: { value: "8C8C8C" } }] }] });
    return { type: "doc", content: [beside(), { type: "paragraph", attrs: { styleId: attrs.styleId, ...value, pageBreakBefore: null, numbering: null }, content: [{ type: "text", text: t("format.p.sample") }] }, beside()] };
  }, [JSON.stringify(value)]);

  const apply = () => {
    const { tabs, ...rest } = patch;
    const commands: Command[] = [];
    if (Object.keys(rest).length) commands.push(setParagraph(rest));
    if (tabs) commands.push(tabsCommand(tabs));
    if (defaultStop !== parts.settings.defaultTabStop) commands.push((state, dispatch) => { dispatch?.(setPart(state, state.tr, ["settings", "defaultTabStop"], defaultStop)); return true; });
    if (commands.length) run(editor, batch(...commands));
    close();
  };
  return (
    <Dialog title={t("format.p.title")} width={540} onClose={close} onSubmit={apply} footer={<>
      <Button onClick={close}>{t("common.cancel")}</Button>
      <Button variant="primary" type="submit">{t("common.apply")}</Button>
    </>}>
      <Tabs label={t("format.p.tabs")} value={tab} onChange={(id) => setTab(id)} items={(["spacing", "stops", "flow", "borders"] as const).map((id) => ({ id, label: t(`format.p.${id}`) }))} />
      <div className="fx-tab" role="tabpanel" style={{ minHeight: 336 }}>
        {tab === "spacing" && <SpacingFields {...fields} />}
        {tab === "stops" && (
          <>
            <TabFields stops={value.tabs ?? []} onChange={(tabs) => fields.onChange({ tabs })} />
            <LengthField inline label={t("format.p.stopDefault")} value={defaultStop} min={20} max={14400} onChange={setDefaultStop} />
          </>
        )}
        {tab === "flow" && <FlowFields {...fields} />}
        {tab === "borders" && <BorderFields {...fields} />}
      </div>
      {tab !== "flow" && <DocPreview doc={sample} parts={parts} zoom={0.75} padding="14px 24px 14px 52px" className="fx-para-sample" />}
    </Dialog>
  );
}

/** Each paragraph keeps only what differs from its own style. */
const tabsCommand = (tabs: NonNullable<ParagraphProps["tabs"]>): Command => (state, dispatch) => {
  const { tr } = state;
  const resolver = getResolver(getParts(state));
  for (const { node, pos } of selectedParagraphs(state)) {
    const style = resolver.style(resolver.paragraphStyleId(node.attrs)).paragraph.tabs;
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, tabs: ownTabs(tabs, style) }, node.marks);
  }
  dispatch?.(tr);
  return true;
};
