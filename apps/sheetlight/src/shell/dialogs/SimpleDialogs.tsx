import { currentLocale } from "@/lib/locale";
import { useEffect, useState } from "react";
import { t } from "@/app/i18n";
import { product } from "@/lib/product";
import type { PasteMode } from "@/engine/contract";
import type { SheetId } from "@/engine/types";
import { charsToPx, currentSize, pointsToPx, pxToChars, pxToPoints, setHidden, setSize, shiftCells } from "@/hooks/actions/data-actions";
import { goTo } from "@/hooks/actions/find-actions";
import { deleteSheet, setSheetHidden } from "@/hooks/actions/sheet-actions";
import type { CellShift } from "@/hooks/selection-ops";
import { sessionFileName } from "@/hooks/workbook-session";
import { useStore } from "@/hooks/store";
import { Button, Checkbox, Dialog, TextField } from "@/ui";
import { useController } from "../context";
import { Mark } from "../Mark";
import { OkCancel, Radios, type CloseProps } from "./parts";

export function GoToDialog({ onClose }: CloseProps) {
  const controller = useController();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog title={t("dlg.goTo")} width={360} onClose={onClose} footer={<OkCancel onClose={onClose} disabled={!text.trim()} />}
      onSubmit={() => { if (text.trim()) void goTo(controller, text).then((message) => (message ? setError(message) : onClose())); }}>
      <TextField label={t("dlg.reference")} placeholder={t("dlg.referenceExample")} value={text} error={error} onChange={(next) => {
        setText(next);
        setError(null);
      }} />
    </Dialog>
  );
}

export function ShiftCellsDialog({ insert, onClose }: CloseProps & { insert: boolean }) {
  const controller = useController();
  const [shift, setShift] = useState<CellShift>(insert ? "down" : "up");
  const options: { value: CellShift; label: string }[] = insert ? [
    { value: "right", label: t("dlg.shiftRight") }, { value: "down", label: t("dlg.shiftDown") },
    { value: "entireRow", label: t("dlg.insertRow") }, { value: "entireCol", label: t("dlg.insertCol") },
  ] : [
    { value: "left", label: t("dlg.shiftLeft") }, { value: "up", label: t("dlg.shiftUp") },
    { value: "entireRow", label: t("dlg.deleteRow") }, { value: "entireCol", label: t("dlg.deleteCol") },
  ];
  const title = t(insert ? "dlg.insertCells" : "dlg.deleteCells");
  return (
    <Dialog title={title} width={360} onClose={onClose} footer={<OkCancel onClose={onClose} />} onSubmit={() => { onClose(); void shiftCells(controller, insert, shift); }}>
      <Radios<CellShift> label={title} value={shift} options={options} onChange={setShift} />
    </Dialog>
  );
}

const MODES = { all: "dlg.pasteAll", formulas: "dlg.pasteFormulas", values: "dlg.pasteValues", formats: "dlg.pasteFormats", transpose: "dlg.pasteTranspose" } as const;

export function PasteSpecialDialog({ onClose }: CloseProps) {
  const controller = useController();
  const [mode, setMode] = useState<PasteMode>("all");
  return (
    <Dialog title={t("dlg.pasteSpecial")} width={320} onClose={onClose} footer={<OkCancel onClose={onClose} ok={t("cmd.edit.paste")} />} onSubmit={() => { onClose(); void controller.paste(mode); }}>
      <Radios<PasteMode> label={t("dlg.pasteSpecial")} value={mode} onChange={setMode} options={(Object.keys(MODES) as (keyof typeof MODES)[]).map((value) => ({ value, label: t(MODES[value]) }))} />
    </Dialog>
  );
}

export function SizeDialog({ axis, onClose }: CloseProps & { axis: "row" | "col" }) {
  const controller = useController();
  const row = axis === "row";
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    void currentSize(controller, axis).then((px) => { if (!gone) setText(String(row ? pxToPoints(px) : pxToChars(px)).replace(".", currentLocale().decimal)); });
    return () => { gone = true; };
  }, [controller, axis, row]);
  if (text === null) return null;

  const value = Number(text.replace(",", "."));
  const max = row ? 409 : 255;
  const valid = text.trim() !== "" && value >= 0 && value <= max;
  const title = t(row ? "dlg.rowHeight" : "dlg.colWidth");
  return (
    <Dialog title={title} width={320} onClose={onClose} footer={<OkCancel onClose={onClose} disabled={!valid} />} onSubmit={() => {
      if (!valid) return;
      onClose();
      // Excel hides what has no size.
      if (value === 0) void setHidden(controller, axis, true);
      else void setSize(controller, axis, row ? pointsToPx(value) : charsToPx(value));
    }}>
      <TextField label={`${title} (${t(row ? "dlg.points" : "dlg.characters")})`} inputMode="decimal" value={text} onChange={setText} error={valid ? undefined : t("dlg.sizeError", { max })} />
    </Dialog>
  );
}

export function DeleteSheetDialog({ sheet, onClose }: CloseProps & { sheet: SheetId }) {
  const controller = useController();
  const name = controller.session?.info.sheets.find(({ id }) => id === sheet)?.name ?? "";
  return (
    <Dialog alert title={t("dlg.deleteSheet")} width={400} onClose={onClose} footer={<OkCancel danger onClose={onClose} ok={t("common.delete")} />}
      onSubmit={() => { onClose(); void deleteSheet(controller, sheet); }}>
      <p>{t("dlg.deleteSheetText", { name })}</p>
    </Dialog>
  );
}

export function UnhideSheetsDialog({ onClose }: CloseProps) {
  const controller = useController();
  const hidden = controller.session?.info.sheets.filter((sheet) => sheet.hidden) ?? [];
  const [chosen, setChosen] = useState<readonly SheetId[]>(() => hidden.slice(0, 1).map(({ id }) => id));
  return (
    <Dialog title={t("dlg.unhide")} width={340} onClose={onClose} footer={<OkCancel onClose={onClose} ok={t("dlg.show")} disabled={!chosen.length} />} onSubmit={() => {
      onClose();
      void (async () => { for (const id of chosen) await setSheetHidden(controller, id, false); })();
    }}>
      {hidden.length === 0 && <p>{t("dlg.noHidden")}</p>}
      {hidden.map(({ id, name }) => (
        <Checkbox key={id} checked={chosen.includes(id)} onChange={(on) => setChosen(on ? [...chosen, id] : chosen.filter((other) => other !== id))}>{name}</Checkbox>
      ))}
    </Dialog>
  );
}

export function AboutDialog({ onClose }: CloseProps) {
  return (
    <Dialog title={t("dlg.about")} width={380} onClose={onClose} onSubmit={onClose} footer={<Button type="submit" variant="primary">{t("common.close")}</Button>}>
      <div className="about">
        <Mark size={44} />
        <div>
          <p>{t("dlg.aboutText")}</p>
          <p className="ui-note">{t("dlg.aboutVersion", { ...useStore(product) })}<br />{t("dlg.aboutEngine")}</p>
        </div>
      </div>
    </Dialog>
  );
}

/** Before closing something that has changes. */
export function UnsavedDialog() {
  const { manager } = useController();
  const pending = useStore(manager.pending);
  if (!pending) return null;
  const session = manager.byId(pending.sessionId);
  const answer = (choice: "save" | "discard" | "cancel") => void manager.confirmPending(choice);
  return (
    <Dialog key={pending.sessionId} alert title={t("dlg.unsavedTitle")} onClose={() => answer("cancel")} onSubmit={() => answer("save")} footer={(
      <>
        <Button onClick={() => answer("cancel")}>{t("common.cancel")}</Button>
        <Button variant="danger" onClick={() => answer("discard")}>{t("dlg.dontSave")}</Button>
        <Button type="submit" variant="primary" data-autofocus="">{t("common.save")}</Button>
      </>
    )}>
      <p>{t("dlg.unsavedText", { name: session ? sessionFileName(session.meta.get()) : "" })}</p>
    </Dialog>
  );
}

/** Something to decide before going on. */
export function QuestionDialog() {
  const question = useStore(useController().manager.question);
  if (!question) return null;
  const { title, text, choices, answer } = question;
  const others = choices.slice(0, -1);
  const main = choices[choices.length - 1];
  return (
    <Dialog key={title} alert title={title} onClose={() => answer(null)} onSubmit={() => answer(main.id)} footer={(
      <>
        <Button onClick={() => answer(null)}>{t("common.cancel")}</Button>
        {others.map(({ id, label, danger }) => <Button key={id} variant={danger ? "danger" : undefined} onClick={() => answer(id)}>{label}</Button>)}
        <Button type="submit" variant="primary" data-autofocus="">{main.label}</Button>
      </>
    )}>
      <p>{text}</p>
    </Dialog>
  );
}
