import { useMemo, useState } from "react";
import { backend, describeError } from "@/app/backend";
import { allCommands } from "@/app/commands";
import { getLanguageChoice, setLanguage, t, translate, useLanguage, type LanguageChoice } from "@/app/i18n";
import { notify } from "@/app/messages";
import { product } from "@/app/product";
import { useStore } from "@/app/store";
import type { PanelProps } from "@/app/panels";
import { formatShortcut } from "@/app/shortcuts";
import { AUTO_CORRECT, type AutoCorrect } from "@/editor/core";
import { Button, Checkbox, Dialog, Select, TextField } from "@/ui";
import { Row, Tabs } from "../shared/controls";
import "./messages";
import "./settings.css";
import { initialsOf, updateSettings, useSettings } from "./store";

const TABS = ["general", "writing", "shortcuts"] as const;
type Tab = (typeof TABS)[number];
const CORRECTIONS = Object.keys(AUTO_CORRECT) as (keyof AutoCorrect)[];
/** Everything is applied at once, so there is nothing to save. */
export default function SettingsDialog({ close }: PanelProps) {
  const settings = useSettings();
  const language = useLanguage();
  const { name, version } = useStore(product);
  const [tab, setTab] = useState<Tab>("general");
  const [query, setQuery] = useState("");
  const rows = useMemo(() => allCommands().flatMap((command) => (command.shortcut ? [{ id: command.id, name: translate(command.label), keys: formatShortcut(command.shortcut) }] : []))
    .sort((a, b) => a.name.localeCompare(b.name, language)), [language]);
  const wanted = query.trim().toLocaleLowerCase();
  const shown = rows.filter((row) => !wanted || row.name.toLocaleLowerCase().includes(wanted) || row.keys.toLocaleLowerCase().includes(wanted));
  return (
    <Dialog title={t("settings.title")} width={500} onClose={close} onSubmit={close}>
      <Tabs label={t("settings.tabs")} value={tab} onChange={(id) => setTab(id)} items={TABS.map((id) => ({ id, label: t(`settings.${id}`) }))} />
      <div className="fx-tab" role="tabpanel" style={{ minHeight: 380 }}>
        {tab === "general" && (
          <>
            <div className="fx-row" style={{ gridTemplateColumns: "1fr 96px" }}>
              <TextField label={t("settings.author")} value={settings.author} maxLength={80} onChange={(author) => updateSettings({ author })} data-autofocus />
              <TextField label={t("settings.initials")} value={settings.initials} maxLength={5} placeholder={initialsOf(settings.author)} onChange={(initials) => updateSettings({ initials })} />
            </div>
            <p className="ui-note" style={{ marginTop: -10 }}>{t("settings.authorHint")}</p>
            <Row>
              <Select label={t("settings.language")} value={getLanguageChoice()} onChange={(choice: LanguageChoice) => setLanguage(choice)}
                options={[{ value: "system", label: t("settings.system") }, { value: "es", label: "Español" }, { value: "en", label: "English" }]} />
              <Select label={t("settings.theme")} value={settings.theme} options={(["light", "dark", "auto"] as const).map((value) => ({ value, label: t(`settings.${value === "auto" ? "system" : value}`) }))} onChange={(theme) => updateSettings({ theme })} />
              <Select label={t("settings.unit")} value={settings.unit} options={(["cm", "in", "pt"] as const).map((value) => ({ value, label: t(`settings.${value}`) }))} onChange={(unit) => updateSettings({ unit })} />
            </Row>
            <Checkbox checked={settings.showResolved} onChange={(showResolved) => updateSettings({ showResolved })}>{t("settings.showResolved")}</Checkbox>
            <div className="fx-about"><Button onClick={() => void backend.showNotices().catch((error) => notify({ tone: "error", text: describeError(error) }))}>{t("settings.notices")}</Button><span>{`${name} ${version}`}</span></div>
          </>
        )}
        {tab === "writing" && (
          <>
            <Checkbox checked={settings.spellcheck} onChange={(spellcheck) => updateSettings({ spellcheck })}>{t("settings.spellcheck")}</Checkbox>
            <fieldset className="fx-group">
              <legend>{t("settings.corrections")}</legend>
              {CORRECTIONS.map((name) => (
                <Checkbox key={name} checked={settings.autoCorrect[name] ?? AUTO_CORRECT[name]} onChange={(on) => updateSettings({ autoCorrect: { ...settings.autoCorrect, [name]: on } })}>{t(`settings.${name}`)}</Checkbox>
              ))}
              <p className="ui-note">{t("settings.correctionsHint")}</p>
            </fieldset>
          </>
        )}
        {tab === "shortcuts" && (
          <>
            <TextField value={query} onChange={setQuery} placeholder={t("settings.search")} aria-label={t("settings.search")} />
            <div className="fx-keys" tabIndex={0} role="region" aria-label={t("settings.shortcuts")}>
              <table>
                <thead><tr><th scope="col">{t("settings.action")}</th><th scope="col">{t("settings.keys")}</th></tr></thead>
                <tbody>{shown.map((row) => <tr key={row.id}><td>{row.name}</td><td>{row.keys}</td></tr>)}</tbody>
              </table>
              {shown.length === 0 && <p className="fx-empty">{t("common.noResults")}</p>}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
