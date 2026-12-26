/** Search of actions, headings and pages, after Doclight's palette. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { searchBy } from "@/features/palette/search";
import { activePaper } from "~/app/session";
import { allCommands, execute, isEnabled, nameOf, paletteOpen, whyNot } from "./commands";
import { shortcutOf } from "./Tool";

interface Entry { key: string; text: string; words?: string; hint?: string; /** Why it cannot be chosen now. */ off?: string; run(): void }

/** What is offered before writing anything. */
const FIRST = ["file.open", "find", "table.join", "shrink", "sign", "file.print", "file.save", "view.table"];

export function Palette() {
  const open = useStore(paletteOpen);
  return open ? <PaletteDialog /> : null;
}

function PaletteDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const chosen = useRef<Entry | null>(null);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      activePaper()?.focus();
      // After the focus is back.
      const entry = chosen.current;
      if (entry) queueMicrotask(entry.run);
    };
  }, []);

  const { commands, places: headings } = useMemo(() => {
    const paper = activePaper();
    const rank = (id: string) => (FIRST.includes(id) ? FIRST.indexOf(id) : FIRST.length);
    const go = (at: number) => () => { paper!.stage?.goTo(at); paper!.focus(); };
    return {
      commands: allCommands().filter(({ hidden }) => !hidden).sort((a, b) => rank(a.id) - rank(b.id)).map((command): Entry => ({
        key: command.id, text: nameOf(command), words: `${t(command.label)}${command.words ? `, ${t(command.words)}` : ""}`, hint: shortcutOf(command.id), run: () => execute(command.id),
        ...(!isEnabled(command, paper) && { off: whyNot(command) }),
      })),
      places: (paper?.heads() ?? []).map((head, index): Entry => ({ key: `head-${index}`, text: head.title, hint: String(Math.floor(head.at) + 1), run: go(head.at) })),
    };
  }, []);

  const typed = query.trim() !== "";
  // What cannot be used now is found by its name, after the rest, and says why.
  const found = searchBy(typed ? commands : commands.filter(({ off }) => !off), query, typed ? 20 : 8);
  const actions = [...found.filter(({ off }) => !off), ...found.filter(({ off }) => off)];
  const page = Number(query);
  const pages = Number.isInteger(page) && page > 0 && page <= (activePaper()?.sheets.length ?? 0)
    ? [{ key: "page", text: t("app.goPage", { at: page }), run: () => { activePaper()?.stage?.goTo(page - 1); activePaper()?.focus(); } }] : [];
  const places: Entry[] = [...pages, ...searchBy(headings, query, typed ? 30 : 12)];
  const all = [...actions, ...places];
  const current = Math.min(at, all.length - 1);
  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [current, query]);

  const choose = (entry: Entry | undefined) => {
    if (!entry || entry.off) return;
    chosen.current = entry;
    paletteOpen.set(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && all.length) {
      event.preventDefault();
      setAt((current + step + all.length) % all.length);
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      choose(all[current]);
    }
  };
  const section = (title: string, entries: Entry[], offset: number) => entries.length > 0 && (
    <div role="group" aria-label={title}>
      <div className="palette-title" aria-hidden="true">{title}</div>
      {entries.map((entry, index) => (
        <button key={entry.key} id={`palette-${offset + index}`} type="button" role="option" tabIndex={-1} aria-disabled={entry.off ? true : undefined} aria-selected={offset + index === current}
          onPointerMove={() => setAt(offset + index)} onClick={() => choose(entry)}>
          <span>{entry.text}</span>{entry.off ? <small>{entry.off}</small> : entry.hint && <kbd>{entry.hint}</kbd>}
        </button>
      ))}
    </div>
  );
  return (
    <dialog ref={dialog} className="palette" aria-label={t("app.search")} onCancel={(event) => { event.preventDefault(); paletteOpen.set(false); }}
      onPointerDown={(event) => { if (event.target === event.currentTarget) paletteOpen.set(false); }}>
      <div className="palette-box">
        <input autoFocus placeholder={t("app.palettePlaceholder")} aria-label={t("app.search")} role="combobox" aria-expanded="true" aria-controls="palette-list"
          aria-activedescendant={all.length ? `palette-${current}` : undefined} spellCheck={false} autoComplete="off" value={query} onKeyDown={onKeyDown}
          onChange={(event) => { setQuery(event.target.value); setAt(0); }} />
        <div className="palette-list" id="palette-list" role="listbox" ref={list}>
          {section(t("app.actions"), actions, 0)}
          {section(t("app.places"), places, actions.length)}
          {all.length === 0 && <div className="palette-title">{t("app.nothing")}</div>}
        </div>
      </div>
    </dialog>
  );
}
