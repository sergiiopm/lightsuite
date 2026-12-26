import { useEffect, useState } from "react";
import { getLanguage, getLanguageChoice, setLanguage, t, useLanguage, type LanguageChoice } from "@/app/i18n";
import type { CsvOptions, SortKey } from "@/engine/contract";
import { colName, rangeName } from "@/engine/types";
import { autoLabel, CSV_DECIMALS, CSV_DELIMITERS, CSV_ENCODINGS, describeCsvOptions } from "@/files/csv";
import { prepareSort, sortRange, type SortSetup } from "@/hooks/actions/data-actions";
import { useSettings } from "@/hooks/use-settings";
import type { FunctionsLanguage } from "@/lib/locale";
import type { RegionChoice, ThemePreference } from "@/lib/settings";
import { Button, Checkbox, Dialog, IconButton, Select } from "@/ui";
import { useController } from "../context";
import { familiesWith } from "../fonts";
import { OkCancel, type CloseProps } from "./parts";

const MAX_LEVELS = 64;
/** Those that the list offers. */
const MAX_COLUMNS = 500;

export function SortDialog({ onClose }: CloseProps) {
  const controller = useController();
  const [setup, setSetup] = useState<SortSetup | null>(null);
  const [hasHeader, setHasHeader] = useState(false);
  const [levels, setLevels] = useState<SortKey[]>([]);
  useEffect(() => {
    let gone = false;
    void prepareSort(controller).then((result) => {
      if (gone) return;
      if (!result) return onClose();
      setSetup(result);
      setHasHeader(result.hasHeader);
      setLevels([{ col: result.activeCol, ascending: true }]);
    });
    return () => { gone = true; };
  }, [controller, onClose]);
  if (!setup) return null;

  const columns = Array.from({ length: Math.min(setup.range.c1 - setup.range.c0 + 1, MAX_COLUMNS) }, (_, i) => {
    const col = setup.range.c0 + i;
    return { value: String(col), label: (hasHeader && setup.headerLabels[i]) || t("msg.column", { name: colName(col) }) };
  });
  const change = (index: number, patch: Partial<SortKey>) => setLevels(levels.map((level, at) => (at === index ? { ...level, ...patch } : level)));
  return (
    <Dialog title={t("dlg.sort")} width={520} onClose={onClose} footer={<OkCancel onClose={onClose} ok={t("dlg.sort")} />} onSubmit={() => {
      onClose();
      void sortRange(controller, setup.range, levels, hasHeader);
    }}>
      <p className="ui-note">{t("dlg.sortRange", { range: rangeName(setup.range) })}</p>
      <div className="levels">
        {levels.map((level, index) => (
          <div key={index} className="level">
            <span>{t(index ? "dlg.thenBy" : "dlg.sortBy")}</span>
            <Select aria-label={t("dlg.column")} value={String(level.col)} options={columns} onChange={(col) => change(index, { col: Number(col) })} />
            <Select aria-label={t("dlg.order")} value={level.ascending ? "asc" : "desc"} options={[{ value: "asc", label: t("dlg.aToZ") }, { value: "desc", label: t("dlg.zToA") }]}
              onChange={(order) => change(index, { ascending: order === "asc" })} />
            <IconButton icon="x" label={t("dlg.removeLevel")} disabled={levels.length === 1} onClick={() => setLevels(levels.filter((_, at) => at !== index))} />
          </div>
        ))}
      </div>
      <div className="level-foot">
        <Checkbox checked={hasHeader} onChange={setHasHeader}>{t("dlg.hasHeaders")}</Checkbox>
        <Button icon="plus" disabled={levels.length >= MAX_LEVELS} onClick={() => setLevels([...levels, { col: setup.range.c0, ascending: true }])}>{t("dlg.addLevel")}</Button>
      </div>
    </Dialog>
  );
}

/** A tab character is not a good value for an option. */
const AUTO = "auto";
const toToken = (value: string | null): string => (value === null ? AUTO : value === "\t" ? "tab" : value);
const fromToken = <T extends string>(token: string): T | null => (token === AUTO ? null : ((token === "tab" ? "\t" : token) as T));
const choices = (list: readonly { value: string; label: string }[], auto = true) => [
  ...(auto ? [{ value: AUTO, label: autoLabel() }] : []), ...list.map(({ value, label }) => ({ value: toToken(value), label })),
];

export function CsvOptionsDialog({ sessionId, onClose }: CloseProps & { sessionId: string }) {
  const controller = useController();
  const session = controller.manager.byId(sessionId);
  const found = session?.info.csv ?? null;
  const [delimiter, setDelimiter] = useState(toToken(found?.delimiter ?? null));
  const [encoding, setEncoding] = useState(toToken(found?.encoding ?? null));
  const [decimal, setDecimal] = useState(toToken(found?.decimal ?? null));
  if (!session) return null;
  return (
    <Dialog title={t("dlg.csvTitle")} width={420} onClose={onClose} footer={<OkCancel onClose={onClose} ok={t("dlg.reopen")} />} onSubmit={() => {
      onClose();
      void controller.manager.reopenCsv(session, {
        delimiter: fromToken<NonNullable<CsvOptions["delimiter"]>>(delimiter),
        encoding: fromToken<NonNullable<CsvOptions["encoding"]>>(encoding),
        decimal: fromToken<NonNullable<CsvOptions["decimal"]>>(decimal),
      });
    }}>
      {found && <p className="ui-note">{t("dlg.csvDetected", { options: describeCsvOptions(found) })}</p>}
      <Select label={t("dlg.delimiter")} value={delimiter} options={choices(CSV_DELIMITERS)} onChange={setDelimiter} />
      <Select label={t("dlg.encoding")} value={encoding} options={choices(CSV_ENCODINGS)} onChange={setEncoding} />
      <Select label={t("dlg.decimal")} value={decimal} options={choices(CSV_DECIMALS)} onChange={setDecimal} />
      {session.info.dirty && <p className="ui-note" data-error="">{t("dlg.csvLoses")}</p>}
    </Dialog>
  );
}

const SIZES = [8, 9, 10, 11, 12, 14, 16];

export function OptionsDialog({ onClose }: CloseProps) {
  useLanguage();
  const { theme, defaultFont, csv, region, functions } = useSettings();
  const { settings } = useController();
  const setCsv = (patch: Partial<typeof csv>) => settings.update({ csv: { ...csv, ...patch } });
  const sizes = SIZES.includes(defaultFont.size) ? SIZES : [defaultFont.size, ...SIZES];
  return (
    <Dialog title={t("dlg.options")} width={480} onClose={onClose} onSubmit={onClose} footer={<Button type="submit" variant="primary">{t("common.close")}</Button>}>
      <div className="pair">
        <Select label={t("dlg.theme")} value={theme} onChange={(next: ThemePreference) => settings.update({ theme: next })}
          options={[{ value: "system", label: t("dlg.system") }, { value: "light", label: t("dlg.light") }, { value: "dark", label: t("dlg.dark") }]} />
        <Select label={t("dlg.language")} value={getLanguageChoice()} onChange={(next: LanguageChoice) => {
          setLanguage(next);
          // The names of the functions follow it.
          settings.update({});
        }}
          options={[{ value: "system", label: t("dlg.languageSystem") }, { value: "es", label: "Español" }, { value: "en", label: "English" }]} />
        <Select label={t("dlg.defaultFont")} hint={t("dlg.defaultFontHint")} value={defaultFont.family} onChange={(family) => settings.update({ defaultFont: { ...defaultFont, family } })}
          options={familiesWith(defaultFont.family).map((font) => ({ value: font, label: font }))} />
        <Select label={t("dlg.defaultSize")} value={String(defaultFont.size)} onChange={(size) => settings.update({ defaultFont: { ...defaultFont, size: Number(size) } })}
          options={sizes.map((size) => ({ value: String(size), label: String(size) }))} />
        <Select label={t("dlg.region")} value={region} onChange={(next: RegionChoice) => settings.update({ region: next })}
          options={[{ value: "system", label: t("dlg.regionSystem") }, { value: "es", label: t("dlg.spanish") }, { value: "en", label: t("dlg.english") }]} />
        <Select label={t("dlg.functions")} value={functions ?? getLanguage()} onChange={(next: FunctionsLanguage) => settings.update({ functions: next })}
          options={[{ value: "es", label: t("dlg.spanish") }, { value: "en", label: t("dlg.english") }]} />
      </div>
      <h3>{t("dlg.csvFiles")}</h3>
      <div className="pair">
        <Select label={t("dlg.openDelimiter")} value={toToken(csv.delimiter)} options={choices(CSV_DELIMITERS)} onChange={(token) => setCsv({ delimiter: fromToken(token) })} />
        <Select label={t("dlg.openEncoding")} value={toToken(csv.encoding)} options={choices(CSV_ENCODINGS)} onChange={(token) => setCsv({ encoding: fromToken(token) })} />
        <Select label={t("dlg.openDecimal")} value={toToken(csv.decimal)} options={choices(CSV_DECIMALS)} onChange={(token) => setCsv({ decimal: fromToken(token) })} />
        <Select label={t("dlg.saveDelimiter")} value={toToken(csv.saveDelimiter)} options={[{ value: AUTO, label: t("dlg.regionList") }, ...choices(CSV_DELIMITERS, false)]} onChange={(token) => setCsv({ saveDelimiter: fromToken(token) })} />
      </div>
    </Dialog>
  );
}
