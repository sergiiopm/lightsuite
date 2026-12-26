import { useEffect, useRef, useState } from "react";
import { t } from "@/app/i18n";
import type { FindMatch } from "@/engine/contract";
import { cellName } from "@/engine/types";
import { DEFAULT_FIND_OPTIONS, findAll, findNext, replaceAll, replaceOne, revealMatch, type FindOptions } from "@/hooks/actions/find-actions";
import { Button, Checkbox, IconButton, Select, TextField } from "@/ui";
import { useController } from "../context";
import type { CloseProps } from "./parts";

/** Kept while the app is open, as in Excel. */
let lastOptions: FindOptions = DEFAULT_FIND_OPTIONS;
let lastReplacement = "";

/** Find and replace (Ctrl+F, Ctrl+H). It is not modal: the cells can be used while it is open. */
export function FindPanel({ tab, onClose }: CloseProps & { tab: "find" | "replace" }) {
  const controller = useController();
  const [replacing, setReplacing] = useState(tab === "replace");
  const [options, setOptions] = useState(lastOptions);
  const [replacement, setReplacement] = useState(lastReplacement);
  const [results, setResults] = useState<FindMatch[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setReplacing(tab === "replace");
    input.current?.focus();
    input.current?.select();
  }, [tab]);

  const set = (patch: Partial<FindOptions>) => {
    lastOptions = { ...options, ...patch };
    setOptions(lastOptions);
    setResults(null);
  };
  const idle = !options.text || busy;
  const run = async (action: () => Promise<unknown>) => {
    if (idle) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };
  // Excel replaces in what was written, not in results.
  const written = { ...options, lookIn: "formulas" as const };
  const sheetName = (id: number) => controller.session?.info.sheets.find((sheet) => sheet.id === id)?.name ?? "";

  return (
    <div role="dialog" aria-label={t("dlg.findReplace")} className="find" onKeyDown={(event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    }}>
      <form onSubmit={(event) => { event.preventDefault(); void run(() => findNext(controller, options)); }}>
        <div className="find-row">
          <TextField ref={input} data-numbers aria-label={t("dlg.findWhat")} placeholder={t("dlg.findWhat")} value={options.text} onChange={(text) => set({ text })} />
          <IconButton icon="collapse" label={t("dlg.previous")} disabled={idle} onClick={() => void run(() => findNext(controller, options, true))} />
          <IconButton icon="expand" label={t("dlg.next")} disabled={idle} onClick={() => void run(() => findNext(controller, options))} />
          <IconButton icon="x" label={t("common.close")} onClick={onClose} />
        </div>
        {replacing && (
          <TextField data-numbers aria-label={t("dlg.replaceWith")} placeholder={t("dlg.replaceWith")} value={replacement} onChange={(text) => {
            lastReplacement = text;
            setReplacement(text);
          }} />
        )}
        {more && (
          <div className="pair">
            <Select label={t("dlg.within")} value={options.scope} options={[{ value: "sheet", label: t("dlg.inSheet") }, { value: "workbook", label: t("dlg.inWorkbook") }]} onChange={(scope) => set({ scope })} />
            <Select label={t("dlg.direction")} value={options.byColumns ? "cols" : "rows"} options={[{ value: "rows", label: t("dlg.byRows") }, { value: "cols", label: t("dlg.byColumns") }]}
              onChange={(direction) => set({ byColumns: direction === "cols" })} />
            <Select label={t("dlg.lookIn")} value={replacing ? "formulas" : options.lookIn} disabled={replacing} options={[{ value: "formulas", label: t("dlg.inFormulas") }, { value: "values", label: t("dlg.inValues") }]}
              onChange={(lookIn) => set({ lookIn })} />
            <div className="find-checks">
              <Checkbox checked={options.matchCase} onChange={(matchCase) => set({ matchCase })}>{t("dlg.matchCase")}</Checkbox>
              <Checkbox checked={options.wholeCell} onChange={(wholeCell) => set({ wholeCell })}>{t("dlg.wholeCell")}</Checkbox>
            </div>
          </div>
        )}
        <div className="find-actions">
          <IconButton label={t("dlg.findOptions")} text={t("dlg.findOptions")} aria-expanded={more} onClick={() => setMore(!more)} />
          {!replacing && <IconButton label={t("dlg.replace")} text={t("dlg.replace")} onClick={() => setReplacing(true)} />}
          <span />
          <Button disabled={idle} onClick={() => void run(async () => setResults(await findAll(controller, options)))}>{t("dlg.findAll")}</Button>
          {replacing && (
            <>
              <Button disabled={idle} onClick={() => void run(() => replaceAll(controller, written, replacement))}>{t("dlg.replaceAll")}</Button>
              <Button disabled={idle} onClick={() => void run(() => replaceOne(controller, written, replacement))}>{t("dlg.replace")}</Button>
            </>
          )}
          <button type="submit" hidden />
        </div>
      </form>
      {results && (
        <div className="found">
          <p role="status">{results.length ? t("dlg.found", { count: results.length }) : t("dlg.nothingFound")}</p>
          <div>
            {results.map((match) => (
              <button key={`${match.sheet}:${match.row}:${match.col}`} type="button" className="ui-item" onClick={() => void revealMatch(controller, match)}>
                <small>{sheetName(match.sheet)}</small><b>{cellName(match)}</b><span className="ui-item-text">{match.display}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
