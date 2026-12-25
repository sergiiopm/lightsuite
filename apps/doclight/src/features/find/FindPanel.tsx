import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { t, useLanguage } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { formatShortcut } from "@/app/shortcuts";
import { getFind, replaceAll, replaceCurrent, run, setFindQuery, type FindQuery } from "@/editor/core";
import { IconButton, keepFocus } from "@/ui";
import { FeatureIcon } from "../shared/FeatureIcon";
import { isNewRequest, useEditorValue } from "../shared/use-editor";
import "./find.css";
import "./messages";
import { lastQuery, repeat, search, selectedText } from "./query";

export interface FindProps { replace?: boolean }

function Toggle({ label, pressed, onChange, children }: { label: string; pressed: boolean; onChange(on: boolean): void; children: ReactNode }) {
  return <IconButton label={label} pressed={pressed} onClick={() => onChange(!pressed)}><span className="fx-find-glyph">{children}</span></IconButton>;
}

function uncover(editor: Editor, panel: HTMLElement | null): void {
  const scroller = editor.isDestroyed ? null : editor.view.dom.closest(".scroll");
  if (!panel || !scroller) return;
  const cover = panel.getBoundingClientRect();
  try {
    const line = editor.view.coordsAtPos(editor.state.selection.head);
    if (line.top < cover.bottom && line.bottom > cover.top) scroller.scrollTop -= cover.bottom - line.top + 24;
  } catch {
    // The text has just changed.
  }
}

export default function FindPanel({ editor, props, close }: PanelProps<FindProps | undefined>) {
  useLanguage();
  const [query, setQuery] = useState<FindQuery>(() => ({ ...lastQuery(), text: selectedText(editor) || lastQuery().text }));
  const [replacement, setReplacement] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const second = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const status = useEditorValue(editor, (state) => {
    const { matches, current, error } = getFind(state);
    return `${error ? 1 : 0}/${current + 1}/${matches.length}`;
  });
  const [error, current, total] = status.split("/").map(Number);

  const change = (patch: Partial<FindQuery>) => {
    const next = { ...query, ...patch };
    setQuery(next);
    setDone(null);
    search(editor, next);
  };

  // Every time it is asked for, also when it is already open.
  useEffect(() => {
    const asked = isNewRequest(props);
    const text = asked && selectedText(editor);
    if (text && text !== query.text) change({ text });
    else search(editor, query);
    setReplacing(Boolean(props?.replace));
    if (!asked) return;
    input.current?.focus();
    input.current?.select();
  }, [props]);
  // What is found or written never stays behind the panel. A click there moves nothing, as a second one may follow.
  useEffect(() => {
    let handle = 0;
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged && editor.view.hasFocus()) return;
      cancelAnimationFrame(handle);
      // The layout answers first.
      handle = requestAnimationFrame(() => { handle = requestAnimationFrame(() => uncover(editor, panel.current)); });
    };
    editor.on("transaction", onTransaction);
    return () => {
      cancelAnimationFrame(handle);
      editor.off("transaction", onTransaction);
    };
  }, [editor]);
  useEffect(() => () => {
    if (!editor.isDestroyed) run(editor, setFindQuery(null));
  }, [editor]);

  const go = (direction: 1 | -1) => {
    setDone(null);
    repeat(editor, direction);
  };
  const replaceOne = () => {
    const { matches, current: at } = getFind(editor.state);
    const match = matches[at];
    const { from, to } = editor.state.selection;
    // The first press shows what is going to change.
    if (match && (match.from !== from || match.to !== to)) return go(1);
    if (!run(editor, replaceCurrent(replacement))) return;
    search(editor, query);
  };
  const replaceEvery = () => {
    const { length } = getFind(editor.state).matches;
    if (length && run(editor, replaceAll(replacement))) setDone(length);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      if (event.target === second.current) {
        if (event.ctrlKey || event.metaKey) replaceEvery();
        else replaceOne();
      } else go(event.shiftKey ? -1 : 1);
    }
  };
  const message = error ? t("find.invalid") : done !== null ? t("find.replaced", { count: done }) : !query.text ? ""
    : total ? t("find.position", { current, total }) : t("find.none");
  return (
    <div ref={panel} className="fx-find" role="search" aria-label={t("find.title")} onKeyDown={onKeyDown} onMouseDown={keepFocus}>
      <div className="fx-find-row">
        <div className="ui-input fx-find-box" data-error={error > 0 || undefined}>
          <input ref={input} type="text" value={query.text} placeholder={t("find.find")} aria-label={t("find.find")} spellCheck={false}
            aria-invalid={error > 0 || undefined} onChange={(event) => change({ text: event.target.value })} />
          <span aria-live="polite">{message}</span>
        </div>
        <Toggle label={t("find.matchCase")} pressed={Boolean(query.matchCase)} onChange={(matchCase) => change({ matchCase })}>Aa</Toggle>
        <Toggle label={t("find.wholeWord")} pressed={Boolean(query.wholeWord)} onChange={(wholeWord) => change({ wholeWord })}><u>ab</u></Toggle>
        <Toggle label={t("find.regex")} pressed={Boolean(query.regex)} onChange={(regex) => change({ regex })}>.*</Toggle>
        <i className="fx-find-gap" />
        <IconButton label={t("find.previous")} shortcut={formatShortcut("Shift+F3")} disabled={!total} onClick={() => go(-1)}><FeatureIcon name="up" /></IconButton>
        <IconButton label={t("find.next")} shortcut="F3" disabled={!total} onClick={() => go(1)}><FeatureIcon name="down" /></IconButton>
        <IconButton label={t("find.showReplace")} shortcut={formatShortcut("Mod+H")} pressed={replacing} onClick={() => setReplacing(!replacing)}><FeatureIcon name="replace" /></IconButton>
        <IconButton icon="x" label={t("common.close")} onClick={close} />
      </div>
      {replacing && (
        <div className="fx-find-row">
          <input ref={second} type="text" className="ui-input fx-find-box" value={replacement} placeholder={t("find.replace")} aria-label={t("find.replace")}
            spellCheck={false} onChange={(event) => setReplacement(event.target.value)} />
          <button type="button" className="ui-button" disabled={!total} onClick={replaceOne}>{t("find.one")}</button>
          <button type="button" className="ui-button" disabled={!total} data-tip={t("find.allTip")} data-key={formatShortcut("Mod+Enter")} onClick={replaceEvery}>{t("find.all")}</button>
        </div>
      )}
    </div>
  );
}
