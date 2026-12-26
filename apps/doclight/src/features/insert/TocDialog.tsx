import { useMemo, useState } from "react";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { findToc, getOutline } from "@/editor/core";
import { Button, Checkbox, Dialog, NumberField, TextField } from "@/ui";
import "../shared/controls.css";
import { NEW_TOC_LEVELS, documentLanguage, pagesOf, tocLevels, updateAllFields, writeToc } from "./fields";
import "./insert.css";
import "./messages";

export default function TocDialog({ editor, close }: PanelProps) {
  const existing = useMemo(() => findToc(editor.state.doc), []);
  const headings = useMemo(() => {
    const pageOf = pagesOf(editor);
    return getOutline(editor.state).filter((item) => item.text).slice(0, 400).map((item) => ({ ...item, page: pageOf(item.pos + 1) }));
  }, []);
  const [levels, setLevels] = useState(existing ? tocLevels(existing.node.attrs.instr) : NEW_TOC_LEVELS);
  const [withTitle, setWithTitle] = useState(!existing);
  const [title, setTitle] = useState(documentLanguage(editor.state).startsWith("en") ? "Contents" : t("insert.toc.default"));
  const shown = headings.filter((item) => item.level < levels);
  return (
    <Dialog title={t("insert.toc.title")} width={480} onClose={close}
      onSubmit={() => {
        if (!shown.length) return;
        void writeToc(editor, { levels, title: withTitle && title.trim() ? title.trim() : undefined });
        close();
      }}
      footer={<>
        {existing && <Button onClick={() => { void updateAllFields(editor); close(); }}>{t("insert.toc.update")}</Button>}
        <span className="fx-split" />
        <Button onClick={close}>{t("common.cancel")}</Button>
        <Button variant="primary" type="submit" disabled={!shown.length}>{t(existing ? "common.apply" : "common.insert")}</Button>
      </>}>
      <NumberField inline label={t("insert.toc.levels")} value={levels} min={1} max={9} precision={0} onChange={setLevels} />
      <Checkbox checked={withTitle} onChange={setWithTitle}>{t("insert.toc.heading")}</Checkbox>
      {withTitle && <TextField value={title} onChange={setTitle} aria-label={t("insert.toc.heading")} />}
      {shown.length ? (
        <div className="fx-toc" tabIndex={0} role="group" aria-label={t("insert.toc.preview")}>
          {withTitle && title.trim() && <b>{title}</b>}
          {shown.map((item) => (
            <p key={item.pos} style={{ paddingLeft: item.level * 16 }}><span>{item.label && `${item.label} `}{item.text}</span><i /><span>{item.page}</span></p>
          ))}
        </div>
      ) : <p className="ui-note">{t("insert.toc.none")}</p>}
    </Dialog>
  );
}
