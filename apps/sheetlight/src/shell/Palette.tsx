import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { searchBy } from "@doclight/features/palette/search";
import { t, translate } from "@/app/i18n";
import { fold } from "@/app/text";
import { resolveRef } from "@/charts/refs";
import type { AppController } from "@/hooks/app-controller";
import { goTo } from "@/hooks/actions/find-actions";
import { activateSheet } from "@/hooks/actions/sheet-actions";
import { formatShortcut } from "@/hooks/shortcuts";
import { useStore } from "@/hooks/store";
import { sessionFileName } from "@/hooks/workbook-session";
import { SYNONYMS, type CommandText } from "@/locales/commands";
import { MISSING, type Missing } from "@/locales/missing";
import { useController } from "./context";

interface Entry { key: string; text: string; words?: string; hint?: string; run(): void }

/** What is offered before writing anything. */
const FIRST: CommandText[] = [
  "data.filter", "data.sortCustom", "insert.chart", "view.freezePanes", "edit.find", "edit.goTo", "edit.pasteSpecial", "format.cells", "format.autofitCols", "view.toggleTheme",
];

/** Two commands can have the same short name in their menus; in one list they need the whole one. */
const longName = (id: CommandText, label: string): string => {
  const numbers = id.startsWith("format.numFmt.") && !["format.numFmt.percentInteger", "format.numFmt.thousands"].includes(id);
  return numbers ? `${t("shell.numberFormat")}, ${label.toLocaleLowerCase()}` : label.replace(/…$/, "");
};

export function entriesOf(controller: AppController): { actions: Entry[]; places: Entry[] } {
  const { registry, manager, session } = controller;
  const rank = (id: string) => (FIRST.includes(id as CommandText) ? FIRST.indexOf(id as CommandText) : FIRST.length);
  const actions = registry.all()
    .filter(({ id, isEnabled }) => id !== "view.palette" && (isEnabled?.() ?? true))
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map(({ id, label, shortcut }): Entry => ({
      key: id, text: longName(id as CommandText, label), words: `${label}, ${SYNONYMS[id as CommandText] ?? ""}`, hint: shortcut && formatShortcut(shortcut),
      run: () => void controller.runCommand(id, "palette"),
    }));
  const sheets = session?.info.sheets.filter((sheet) => !sheet.hidden && sheet.id !== session.activeSheet) ?? [];
  const places = [
    ...sheets.map((sheet): Entry => ({ key: `sheet-${sheet.id}`, text: sheet.name, words: translate("shell.sheets"), run: () => void activateSheet(controller, sheet.id) })),
    ...manager.sessions.filter((other) => other !== session).map((other): Entry => ({ key: other.id, text: sessionFileName(other.meta.get()), run: () => manager.activate(other.id) })),
  ];
  return { actions, places };
}

/** The search takes no notice of short words, so "A to Z" and "Z to A" are the same for it: what is written as it is goes first. */
export function commandsFor(commands: Entry[], query: string): Entry[] {
  const typed = fold(query.trim());
  if (!typed) return searchBy(commands, query, 8);
  const found = searchBy(commands, query, 20);
  const exact = found.filter((entry) => fold(entry.text).startsWith(typed));
  return [...exact, ...found.filter((entry) => !exact.includes(entry))];
}

const absent = (Object.keys(MISSING) as Missing[]).map((id) => {
  const [text, ...words] = MISSING[id].split(", ");
  return { id, text, words: words.join(", ") };
});

/** What is looked for and is not here. */
export const missingFor = (query: string): Missing[] => (fold(query.trim()).length < 3 ? [] : searchBy(absent, query, 1).map(({ id }) => id));

export function Palette() {
  const { palette } = useController();
  return useStore(palette) ? <PaletteDialog /> : null;
}

function PaletteDialog() {
  const controller = useController();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const chosen = useRef<Entry | null>(null);
  const close = () => controller.palette.set(false);

  useEffect(() => {
    const element = dialog.current!;
    const before = document.activeElement as HTMLElement | null;
    element.showModal();
    return () => {
      element.close();
      // What was being written keeps the focus, unless something is going to run on the cells.
      if (chosen.current || !before?.isConnected || before === document.body) controller.session?.grid?.focus();
      else before.focus({ preventScroll: true });
      const entry = chosen.current;
      if (entry) queueMicrotask(entry.run);
    };
  }, [controller]);

  const { actions: commands, places: known } = useMemo(() => entriesOf(controller), [controller]);
  const typed = query.trim();
  const session = controller.session;
  const reference = session && /\d|:|!/.test(typed) && resolveRef(typed, session.info.sheets, session.activeSheet)
    ? [{ key: "ref", text: t("shell.goToRef", { ref: typed.toUpperCase() }), run: () => void goTo(controller, typed).then((error) => { if (error) controller.notify(error, "error"); }) }] : [];
  const actions = commandsFor(commands, query);
  const places = [...reference, ...searchBy(known, query, typed ? 30 : 12)];
  const missing = missingFor(query);
  const all = reference.length ? [...places, ...actions] : [...actions, ...places];
  const current = Math.min(at, all.length - 1);
  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [current, query]);

  const choose = (entry: Entry | undefined) => {
    if (!entry) return;
    chosen.current = entry;
    close();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation();
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && all.length) {
      event.preventDefault();
      setAt((current + step + all.length) % all.length);
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      choose(all[current]);
    } else if (event.key.toLowerCase() === "k" && event.ctrlKey) {
      event.preventDefault();
      close();
    }
  };
  const section = (title: string, entries: Entry[]) => entries.length > 0 && (
    <div role="group" aria-label={title} key={title}>
      <div className="palette-title" aria-hidden="true">{title}</div>
      {entries.map((entry) => {
        const index = all.indexOf(entry);
        return (
          <button key={entry.key} id={`palette-${index}`} type="button" role="option" tabIndex={-1} aria-selected={index === current}
            onPointerMove={() => setAt(index)} onClick={() => choose(entry)}>
            <span>{entry.text}</span>{entry.hint && <kbd>{entry.hint}</kbd>}
          </button>
        );
      })}
    </div>
  );
  const sections = [section(t("shell.actions"), actions), section(t("shell.goToSheet"), places)];
  return (
    <dialog ref={dialog} className="palette" aria-label={translate("cmd.view.palette")} onCancel={(event) => { event.preventDefault(); close(); }}
      onPointerDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="palette-box">
        <input autoFocus placeholder={t("shell.palettePlaceholder")} aria-label={translate("cmd.view.palette")} role="combobox" aria-expanded="true" aria-controls="palette-list"
          aria-activedescendant={all.length ? `palette-${current}` : undefined} spellCheck={false} autoComplete="off" value={query} onKeyDown={onKeyDown}
          onChange={(event) => { setQuery(event.target.value); setAt(0); }} />
        <div className="palette-list" id="palette-list" role="listbox" ref={list}>
          {reference.length ? sections.reverse() : sections}
          {missing.map((id) => <p key={id} role="note" className="palette-note">{t(`missing.${id}`)}</p>)}
          {all.length + missing.length === 0 && <div className="palette-title">{t("shell.nothing")}</div>}
        </div>
      </div>
    </dialog>
  );
}
