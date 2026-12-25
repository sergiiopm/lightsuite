import { useState } from "react";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { deleteBookmark, getBookmarks, goToBookmark, insertBookmark, run } from "@/editor/core";
import { Button, Dialog, TextField } from "@/ui";
import { ListBox } from "../shared/ListBox";
import { sameJson, useEditorValue } from "../shared/use-editor";
import "./messages";

const names = (state: Parameters<Parameters<typeof useEditorValue>[1]>[0]) => getBookmarks(state.doc).map((item) => item.name).filter((name) => name && !name.startsWith("_"));
export default function BookmarkDialog({ editor, close }: PanelProps) {
  const list = useEditorValue(editor, names, sameJson);
  const [name, setName] = useState("");
  const valid = /^\p{L}[\p{L}\p{N}_]{0,39}$/u.test(name);
  const known = list.includes(name);
  const go = (target: string) => {
    run(editor, goToBookmark(target));
    close();
  };
  return (
    <Dialog title={t("insert.bookmark.title")} onClose={close}
      onSubmit={() => { if (valid) { run(editor, insertBookmark(name)); close(); } }}
      footer={<>
        <Button disabled={!known} onClick={() => { run(editor, deleteBookmark(name)); setName(""); }}>{t("common.delete")}</Button>
        <Button disabled={!known} onClick={() => go(name)}>{t("insert.bookmark.go")}</Button>
        <span className="fx-split" />
        <Button variant="primary" type="submit" disabled={!valid}>{t("common.add")}</Button>
      </>}>
      <TextField label={t("insert.bookmark.name")} value={name} onChange={(value) => setName(value.replace(/ /g, "_"))}
        error={name && !valid ? t("insert.bookmark.invalid") : undefined} hint={known ? t("insert.bookmark.taken") : undefined} />
      <ListBox label={t("insert.bookmark.list")} height={176} value={known ? name : null} onChange={setName} onAccept={go}
        empty={t("insert.bookmark.empty")} items={list.map((id) => ({ id, label: id }))} />
    </Dialog>
  );
}
