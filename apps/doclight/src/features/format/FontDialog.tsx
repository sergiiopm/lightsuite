import { useState } from "react";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { getFormatting, run, runCss, setRun, type RunPatch } from "@/editor/core";
import type { RunProps } from "@/model/document";
import { Button, Dialog } from "@/ui";
import { RunFields } from "./RunFields";
import "./format.css";

/** Drops cleared values. */
export const patched = <T extends object>(value: T, patch: object): T =>
  Object.fromEntries(Object.entries({ ...value, ...patch }).filter(([, item]) => item !== null && item !== undefined)) as T;

export default function FontDialog({ editor, close }: PanelProps) {
  const [now] = useState(() => {
    const { run: value, mixedRun } = getFormatting(editor.state);
    const { doc, selection } = editor.state;
    return { value, mixedRun, text: doc.textBetween(selection.from, Math.min(selection.to, selection.from + 60), " ").trim() || t("format.font.sample") };
  });
  const [patch, setPatch] = useState<RunPatch>({});
  const value = patched<RunProps>(now.value, patch);
  const mixed = new Set([...now.mixedRun].filter((key) => !(key in patch)));
  const apply = () => {
    if (Object.keys(patch).length) run(editor, setRun(patch));
    close();
  };
  return (
    <Dialog title={t("format.font.title")} width={540} onClose={close} onSubmit={apply} footer={<>
      <Button onClick={close}>{t("common.cancel")}</Button>
      <Button variant="primary" type="submit">{t("common.apply")}</Button>
    </>}>
      <div className="fx-font-sample" aria-hidden="true"><span ref={(element) => { if (element) element.style.cssText = runCss({ ...value, hidden: undefined }); }}>{now.text}</span></div>
      <RunFields value={value} mixed={mixed} onChange={(next) => setPatch((before) => ({ ...before, ...next }))} />
    </Dialog>
  );
}
