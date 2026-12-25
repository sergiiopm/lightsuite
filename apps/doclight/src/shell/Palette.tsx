import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { allCommands, type AppCommand } from "@/app/commands";
import { t, translate } from "@/app/i18n";
import { activeDocument, activeEditor } from "@/app/session";
import { useStore } from "@/app/store";
import { styleName } from "@/app/style-names";
import { fold } from "@/app/text";
import { applyStyle, getOutline, run } from "@/editor/core";
import { paletteOpen } from "./commands";
import { execute, stateOf } from "./context";
import { gallery } from "./format";
import { goToHeading } from "./Outline";
import { shortcutOf } from "./Tool";

interface Entry { key: string; text: string; words?: string; hint?: string; run(): void }

/** What is offered before writing anything. */
const FIRST = [
  "find.replace", "review.suggest", "insert.table", "insert.image", "insert.link", "insert.equation", "insert.toc", "insert.pageBreak", "insert.footnote",
  "insert.header", "page.setup", "file.pdf", "file.print", "view.theme",
];

/** In a list without context, "Image" has to say what it does with it. */
function nameOf({ id, label }: AppCommand): string {
  const text = translate(label);
  return id.startsWith("insert.") ? t("shell.insertThing", { name: text[0].toLocaleLowerCase() + text.slice(1) }) : text;
}

/** 0 at the start, 1 at the start of a word, 2 inside one, 3 nowhere. */
function place(text: string, part: string): number {
  const at = text.indexOf(part);
  return at === 0 ? 0 : at < 0 ? 3 : /\W/.test(text[at - 1]) ? 1 : 2;
}

/** Better matches first: everything as it was written, and then where the first word is. */
function search(entries: Entry[], query: string, limit: number): Entry[] {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return entries.slice(0, limit);
  const scored: { entry: Entry; score: number }[] = [];
  for (const entry of entries) {
    const text = fold(entry.text);
    const words = `${text} ${fold(entry.words ?? "")}`;
    if (!terms.every((term) => words.includes(term))) continue;
    scored.push({ entry, score: place(text, terms.join(" ")) * 4 + place(text, terms[0]) });
  }
  return scored.sort((a, b) => a.score - b.score).slice(0, limit).map(({ entry }) => entry);
}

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
      activeEditor()?.view.focus();
      // After the focus is back, so the command works on the selection of the document.
      const entry = chosen.current;
      if (entry) queueMicrotask(entry.run);
    };
  }, []);

  const { commands, styles, headings } = useMemo(() => {
    const document = activeDocument();
    const editor = activeEditor();
    const usable = allCommands().filter((command) => !command.hidden && stateOf(command.id).enabled);
    const rank = (id: string) => (FIRST.includes(id) ? FIRST.indexOf(id) : FIRST.length);
    return {
      commands: usable.sort((a, b) => rank(a.id) - rank(b.id)).map((command): Entry => ({
        key: command.id, text: nameOf(command), words: command.keywords && translate(command.keywords), hint: shortcutOf(command.id),
        run: () => execute(command.id),
      })),
      styles: editor ? gallery(editor).map((style): Entry => ({
        key: `style-${style.id}`, text: t("shell.styleApply", { name: styleName(style) }), run: () => {
          run(editor, applyStyle(style.id));
          editor.view.focus();
        },
      })) : [],
      headings: document ? getOutline(document.editor.state).map(({ text, label }, index): Entry => ({
        key: `heading-${index}`, text: label ? `${label} ${text}` : text, run: () => goToHeading(document, index),
      })) : [],
    };
  }, []);

  const typed = query.trim() !== "";
  const actions = search(typed ? [...commands, ...styles] : commands, query, typed ? 20 : 8);
  const places = search(headings, query, typed ? 30 : 12);
  const all = [...actions, ...places];
  const current = Math.min(at, all.length - 1);
  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [current, query]);

  const choose = (entry: Entry | undefined) => {
    if (!entry) return;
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
        <button key={entry.key} id={`palette-${offset + index}`} type="button" role="option" tabIndex={-1} aria-selected={offset + index === current}
          onPointerMove={() => setAt(offset + index)} onClick={() => choose(entry)}>
          <span>{entry.text}</span>{entry.hint && <kbd>{entry.hint}</kbd>}
        </button>
      ))}
    </div>
  );
  return (
    <dialog ref={dialog} className="palette" aria-label={t("shell.searchAction")} onCancel={(event) => { event.preventDefault(); paletteOpen.set(false); }}
      onPointerDown={(event) => { if (event.target === event.currentTarget) paletteOpen.set(false); }}>
      <div className="palette-box">
        <input autoFocus placeholder={t("shell.palettePlaceholder")} aria-label={t("shell.searchAction")} role="combobox" aria-expanded="true" aria-controls="palette-list"
          aria-activedescendant={all.length ? `palette-${current}` : undefined} spellCheck={false} autoComplete="off" value={query} onKeyDown={onKeyDown}
          onChange={(event) => { setQuery(event.target.value); setAt(0); }} />
        <div className="palette-list" id="palette-list" role="listbox" ref={list}>
          {section(t("shell.actions"), actions, 0)}
          {section(t("shell.inDocument"), places, actions.length)}
          {all.length === 0 && <div className="palette-title">{t("shell.nothing")}</div>}
        </div>
      </div>
    </dialog>
  );
}
