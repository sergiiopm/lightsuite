import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { notify } from "@/app/messages";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { Button, Dialog, Select } from "@/ui";
import { getFeatureHost } from "../host";
import { DocPreview } from "../shared/DocPreview";
import type { Language, Template } from "./build";
import "./messages";
import "./templates.css";
import { TEMPLATE_IDS, buildTemplate, type TemplateId } from "./templates";

const WIDTH = 188;
const COLUMNS = 3;

/** The first page, at the size of a thumbnail. */
function Thumbnail({ body, parts }: Template) {
  const { page, margins } = parts.sections.final;
  const first = useMemo(() => {
    const end = body.content!.findIndex((block) => block.attrs?.pageBreakBefore);
    return end > 0 ? { ...body, content: body.content!.slice(0, end) } : body;
  }, [body]);
  const px = (twips: number) => `${twips / 15}px`;
  return <DocPreview className="fx-page" doc={first} parts={parts} zoom={WIDTH / (page.width / 15)} style={{ width: WIDTH, height: Math.round((WIDTH * page.height) / page.width) }}
    padding={`${px(margins.top)} ${px(margins.right)} 0 ${px(margins.left)}`} />;
}

export default function TemplatesDialog({ close }: PanelProps) {
  const [language, setLanguage] = useState<Language>(() => (document.documentElement.lang.startsWith("en") ? "en" : "es"));
  const [chosen, setChosen] = useState<TemplateId>("blank");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const paper = language === "en" && /-(US|CA)$/i.test(navigator.language) ? "letter" : "a4";
  const templates = useMemo(() => TEMPLATE_IDS.map((id) => ({ id, ...buildTemplate(id, language, { paper }) })), [language, paper]);

  const create = async (id: TemplateId) => {
    if (busy) return;
    setBusy(true);
    const { body, parts } = templates.find((item) => item.id === id)!;
    try {
      await getFeatureHost().openDocument({ title: t(`templates.${id}`), body, parts });
      close();
    } catch (reason) {
      notify({ text: reason instanceof Error ? reason.message : String(reason) });
      setBusy(false);
    }
  };
  const move = (event: KeyboardEvent) => {
    const at = TEMPLATE_IDS.indexOf(chosen);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + COLUMNS, ArrowUp: at - COLUMNS, Home: 0, End: TEMPLATE_IDS.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    if (!TEMPLATE_IDS[next]) return;
    setChosen(TEMPLATE_IDS[next]);
    (list.current!.children[next] as HTMLElement).focus();
  };
  return (
    <Dialog title={t("templates.title")} width={680} onClose={close} onSubmit={() => void create(chosen)} footer={<>
      <Button onClick={close}>{t("common.cancel")}</Button>
      <Button variant="primary" type="submit" disabled={busy}>{t("templates.create")}</Button>
    </>}>
      <div ref={list} className="fx-templates" role="radiogroup" aria-label={t("templates.title")} onKeyDown={move}>
        {templates.map(({ id, body, parts }) => (
          <button key={id} type={id === chosen ? "submit" : "button"} role="radio" aria-checked={id === chosen} tabIndex={id === chosen ? 0 : -1} data-autofocus={id === "blank" || undefined}
            onClick={(event) => { event.preventDefault(); if (event.detail === 0 && id === chosen) void create(id); else setChosen(id); }} onDoubleClick={() => void create(id)}>
            <Thumbnail body={body} parts={parts} />
            <span>{t(`templates.${id}`)}</span>
          </button>
        ))}
      </div>
      <div className="fx-templates-foot">
        <Select inline label={t("templates.language")} value={language} onChange={(value) => setLanguage(value)} options={(["es", "en"] as const).map((value) => ({ value, label: t(`templates.${value}`) }))} />
        <p className="ui-note" role="status">{chosen === "blank" ? "" : t(chosen === "contract" ? "templates.review" : "templates.hint")}</p>
      </div>
    </Dialog>
  );
}
