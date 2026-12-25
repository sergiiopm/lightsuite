import { useState } from "react";
import { getLanguage, t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { insertField, run } from "@/editor/core";
import { Button, Checkbox, Dialog } from "@/ui";
import { ListBox } from "../shared/ListBox";
import { DATE_PICTURES, formatDate } from "./dates";
import { documentLanguage } from "./fields";
import "./messages";

export default function DateDialog({ editor, close }: PanelProps) {
  const [now] = useState(() => new Date());
  const [language] = useState(() => documentLanguage(editor.state) || getLanguage());
  const pictures = DATE_PICTURES[language.toLowerCase().startsWith("es") ? "es" : "en"];
  const [picture, setPicture] = useState(pictures[0]);
  const [live, setLive] = useState(false);
  const insert = () => {
    const text = formatDate(now, picture, language);
    if (live) run(editor, insertField(`${/^[Hh:msAP/M ]+$/.test(picture) && !picture.includes("M/") ? "TIME" : "DATE"} \\@ "${picture}"`, "date", text));
    else editor.view.dispatch(editor.state.tr.insertText(text).scrollIntoView());
    close();
  };
  return (
    <Dialog title={t("insert.date.title")} width={400} onClose={close} onSubmit={insert} footer={<>
      <Button onClick={close}>{t("common.cancel")}</Button>
      <Button variant="primary" type="submit">{t("common.insert")}</Button>
    </>}>
      <ListBox label={t("insert.date.format")} height={260} value={picture} onChange={setPicture} onAccept={insert}
        items={pictures.map((id) => ({ id, label: formatDate(now, id, language) }))} />
      <Checkbox checked={live} onChange={setLive}>{t("insert.date.update")}</Checkbox>
    </Dialog>
  );
}
