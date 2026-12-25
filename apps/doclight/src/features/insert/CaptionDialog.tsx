import { useState } from "react";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { getContext, insertCaption, run } from "@/editor/core";
import { Button, Dialog, Select, TextField } from "@/ui";
import { Row } from "../shared/controls";
import { documentLanguage, parseField } from "./fields";
import "./insert.css";
import "./messages";
import { captionLabels } from "./references";

const LABELS = { es: ["Figura", "Tabla", "Ecuación"], en: ["Figure", "Table", "Equation"] };
export default function CaptionDialog({ editor, close }: PanelProps) {
  const [start] = useState(() => {
    const { state } = editor;
    const own = LABELS[documentLanguage(state).toLowerCase().startsWith("es") ? "es" : "en"];
    const { kind, table } = getContext(state);
    return { labels: [...new Set([...own, ...captionLabels(state)])], label: own[table ? 1 : kind === "math" ? 2 : 0], table: Boolean(table) };
  });
  const [label, setLabel] = useState(start.label);
  const [custom, setCustom] = useState("");
  const [text, setText] = useState("");
  const [place, setPlace] = useState<"above" | "below">(start.table ? "above" : "below");
  // A label is one word inside the field code.
  const name = label === "+" ? custom.trim().replace(/[\s"\\]+/g, "_") : label;
  let number = 1;
  editor.state.doc.nodesBetween(0, editor.state.selection.from, (node) => {
    if (node.type.name === "field" && /^\s*SEQ\s/i.test(node.attrs.instr) && parseField(node.attrs.instr).argument === name) number += 1;
  });
  const insert = () => {
    if (!name) return;
    run(editor, insertCaption(name, text.trim(), place));
    close();
  };
  return (
    <Dialog title={t("insert.caption.title")} onClose={close} onSubmit={insert} footer={<>
      <Button onClick={close}>{t("common.cancel")}</Button>
      <Button variant="primary" type="submit" disabled={!name}>{t("common.insert")}</Button>
    </>}>
      <p className="fx-caption-line">{name || t("insert.caption.label")} {number}{text.trim() && `. ${text.trim()}`}</p>
      <TextField label={t("insert.caption.text")} value={text} onChange={setText} placeholder={t("insert.caption.placeholder")} data-autofocus />
      <Row>
        <Select label={t("insert.caption.label")} value={label} onChange={setLabel}
          options={[...start.labels.map((value) => ({ value, label: value })), { value: "+", label: t("insert.caption.newLabel") }]} />
        <Select label={t("insert.caption.place")} value={place} onChange={(value) => setPlace(value)}
          options={(["above", "below"] as const).map((value) => ({ value, label: t(`insert.caption.${value}`) }))} />
      </Row>
      {label === "+" && <TextField label={t("insert.caption.custom")} value={custom} onChange={setCustom} />}
    </Dialog>
  );
}
