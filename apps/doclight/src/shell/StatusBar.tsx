import type { Mark } from "@tiptap/pm/model";
import { useState, type MouseEvent } from "react";
import { formatNumber, getLanguage, t, useLanguage } from "@/app/i18n";
import { prefs, setPrefs } from "@/app/prefs";
import { activeDocument, activeEditor, documents, useActive, useQuiet } from "@/app/session";
import { useStore } from "@/app/store";
import { isDark } from "@/app/theme";
import { getCommand } from "@/app/commands";
import { getDocumentCounts, getFormatting, getParts, getSelectionCounts, setRun, run } from "@/editor/core";
import { useSettings } from "@/features";
import { getLayout } from "@/layout";
import { Menu, MenuItem, NumberField } from "@/ui";
import { execute } from "./context";
import { shortcutOf } from "./Tool";

const LANGUAGES = ["es-ES", "en-US", "en-GB", "fr-FR", "de-DE", "it-IT", "pt-PT", "ca-ES", "gl-ES", "eu-ES"];
const nameOf = (tag: string) => {
  try {
    const name = new Intl.DisplayNames([getLanguage()], { type: "language", languageDisplay: "dialect" }).of(tag) ?? tag;
    return name[0].toLocaleUpperCase() + name.slice(1);
  } catch {
    return tag;
  }
};
const short = (tag: string) => nameOf(tag.split("-")[0]);

/** For the selection, or for the whole text when nothing is selected. */
function setTextLanguage(lang: string): void {
  const editor = activeEditor();
  if (!editor) return;
  const { state } = editor;
  if (state.selection.empty) {
    const mark: Mark = state.schema.marks.lang.create({ value: lang });
    editor.view.dispatch(state.tr.addMark(0, state.doc.content.size, mark).setMeta("skipTracking", true));
  } else run(editor, setRun({ lang }));
  editor.view.focus();
}

/** The keys stay in the text. */
const keep = { onMouseDown: (event: MouseEvent) => event.preventDefault() };

function PageButton() {
  const { page, pages, web } = useActive(({ layout }) => ({ page: layout.currentPage, pages: layout.pageCount, web: layout.mode === "web" }), { page: 1, pages: 1, web: false });
  if (web) return null;
  return (
    <Menu role="dialog" autoFocus label={t("shell.goToPage")} className="go-to-page" trigger={(props) => (
      <button type="button" data-tip={t("shell.goToPage")} {...props}>{t("shell.page", { page, total: pages })}</button>
    )}>
      {(close) => <GoToPage page={page} pages={pages} close={close} />}
    </Menu>
  );
}
function GoToPage({ page, pages, close }: { page: number; pages: number; close(): void }) {
  const [value] = useState(page);
  return (
    <NumberField label={t("shell.goToPage")} inline value={value} min={1} max={pages} precision={0} onChange={(next) => {
      const editor = activeDocument()?.editor;
      close();
      if (editor) getLayout(editor.view)?.scrollToPage(next);
    }} />
  );
}

function Words() {
  const words = useQuiet(({ editor }) => getDocumentCounts(editor.state).words, 0);
  const selected = useActive((_document, editor) => getSelectionCounts(editor.state)?.words ?? 0, 0);
  const text = selected ? t("shell.selectedWords", { selected: formatNumber(selected), count: words }) : t("shell.words", { count: words });
  return getCommand("tools.wordCount") ? <button type="button" {...keep} onClick={() => execute("tools.wordCount")}>{text}</button> : <span>{text}</span>;
}

function TextLanguage() {
  const lang = useActive((_document, editor) => {
    const { run: value, mixedRun } = getFormatting(editor.state);
    return mixedRun.has("lang") ? "" : value.lang ?? getParts(editor.state).settings.language ?? "";
  }, "");
  return (
    <Menu label={t("shell.language")} trigger={(props) => (
      <button type="button" data-tip={t("shell.language")} {...props}>{lang ? short(lang) : t("common.mixed")}</button>
    )}>
      {[...new Set([...(lang ? [lang] : []), ...LANGUAGES])].map((tag) => (
        <MenuItem key={tag} checked={tag === lang} onSelect={() => setTextLanguage(tag)}>{nameOf(tag)}</MenuItem>
      ))}
    </Menu>
  );
}

export function StatusBar() {
  useLanguage();
  useSettings();
  const { zoom, view } = useStore(prefs);
  const saving = useStore(documents, ({ list, active }) => list.find((item) => item.key === active)?.saving ?? false);
  return (
    <footer className="status">
      <div>
        <PageButton />
        <Words />
        <TextLanguage />
        <span role="status">{saving ? t("shell.saving") : ""}</span>
      </div>
      <div {...keep}>
        <button type="button" onClick={() => execute("view.web")}>{t(view === "web" ? "shell.pages" : "shell.web")}</button>
        <button type="button" onClick={() => execute("view.theme")}>{t(isDark() ? "shell.light" : "shell.dark")}</button>
        <button type="button" aria-label={t("shell.zoomOut")} data-tip={t("shell.zoomOut")} data-key={shortcutOf("view.zoomOut")} onClick={() => execute("view.zoomOut")}>−</button>
        <button type="button" className="status-zoom" data-tip={t("shell.zoomTo")} onClick={() => setPrefs({ zoom: 1 })}>{Math.round(zoom * 100)} %</button>
        <button type="button" aria-label={t("shell.zoomIn")} data-tip={t("shell.zoomIn")} data-key={shortcutOf("view.zoomIn")} onClick={() => execute("view.zoomIn")}>+</button>
      </div>
    </footer>
  );
}
