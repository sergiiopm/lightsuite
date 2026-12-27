/** One bar, about what is being done. */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { formatNumber, t, useLanguage } from "@/app/i18n";
import { formatShortcut } from "@/app/shortcuts";
import { useStore } from "@/app/store";
import { fromKeyboard } from "@/ui";
import type { Paper } from "~/app/paper";
import { activePaper, usePaper } from "~/app/session";
import { close, search, step } from "~/find/finder";
import { asked } from "~/read/commands";
import { TintTool } from "~/mark/TintTool";
import { heldOf } from "~/mark/marks";
import { InkTools, SignTools } from "~/sign/Tools";
import { ShrinkTools } from "~/shrink/Tools";
import { carrying } from "~/table/carry";
import { choose, readPages } from "~/table/sheets";
import { CarryTools, JoinMenu, PagesTools } from "~/table/Tools";
import { shortcutOf, Tool } from "./Tool";

export type Kind = "empty" | "read" | "text" | "find" | "pages" | "carry" | "shrink" | "sign" | "ink";
const kindOf = (paper: Paper): Kind => (carrying.get() ? "carry" : paper.mode === "shrink" ? "shrink" : paper.mode === "sign" ? "sign" : heldOf(paper)?.kind === "ink" ? "ink" : paper.chosen.length ? "pages" : paper.range ? "text" : paper.find ? "find" : "read");

export const Gap = () => <i className="gap" />;
export const Push = () => <i className="push" />;

export function Bar() {
  useLanguage();
  useStore(carrying, (now) => now !== null);
  const kind = usePaper<Kind>(kindOf, "empty");
  // The tools fade in only when the pointer brought them.
  const [now, setNow] = useState({ kind, fade: false });
  if (now.kind !== kind) setNow({ kind, fade: !fromKeyboard() });
  return (
    <div className="bar" role="toolbar" aria-label={t("app.tools")} onKeyDown={moveWithArrows}>
      <Tool id="edit.undo" /><Tool id="edit.redo" /><Gap />
      <div className="tools-room context" key={kind} data-context={kind} data-fade={now.fade || undefined}>{CONTEXTS[kind]()}</div>
    </div>
  );
}
const CONTEXTS: Record<Kind, () => ReactNode> = {
  empty: () => null,
  read: () => <><PageField /><Gap /><JoinMenu /><Tool id="shrink" keep text={t("shrink.short")} /><Tool id="sign" keep text={t("sign.short")} /><Tool id="word" keep text={t("word.short")} /><Push /><Tool id="view.table" text={t("table.short")} /><Tool id="find" keep label={t("find.title")} text={<>{t("find.short")} <kbd>{shortcutOf("find")}</kbd></>} /></>,
  text: () => <><span className="where">{t("read.text")}</span><Tool id="text.copy" keep text={t("read.copy")} /><Gap /><TintTool /><Tool id="mark.underline" text={t("mark.doUnder")} /><Tool id="mark.strike" text={t("mark.doStrike")} /><Tool id="mark.comment" text={t("mark.doComment")} /><Push /><Tool id="find" label={t("read.findThis")} text={t("read.findIt")} /></>,
  find: () => <FindTools />,
  pages: () => <PagesTools />,
  carry: () => <CarryTools />,
  shrink: () => <ShrinkTools />,
  sign: () => <SignTools />,
  ink: () => <InkTools />,
};

/** All of it selected at once, because whoever types does not wait. A press puts the caret after, so then it is done again. */
export function whole(box: HTMLInputElement): void {
  box.select();
  if (!fromKeyboard()) requestAnimationFrame(() => box.select());
}
/** The page that is read. A number goes there. */
function PageField() {
  const [now, total] = usePaper((paper) => [paper.now + 1, paper.sheets.length], [1, 1]);
  const [text, setText] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const count = useStore(asked);
  const first = useRef(count);
  useEffect(() => { if (count !== first.current) field.current?.focus(); }, [count]);
  // Several choose them, and one goes there.
  const pages = text === null ? [now] : readPages(text, total);
  const good = pages !== null;
  return (
    <>
      <input ref={field} className="ui-input page-field" autoComplete="off" spellCheck={false} aria-label={t("read.goTo")} data-tip={t("read.goTo")} data-key={shortcutOf("page.go")} aria-invalid={!good || undefined}
        value={text ?? formatNumber(now)} onFocus={(event) => { setText(String(now)); whole(event.target); }} onBlur={() => setText(null)}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          if (event.key === "Enter" && !good) return;
          const paper = activePaper();
          if (paper && pages && event.key === "Enter") {
            if (pages.length > 1) choose(paper, pages.map((number) => paper.sheets[number - 1].id));
            paper.stage?.goTo(pages[0] - 1);
          }
          paper?.focus();
        }} />
      <span className="page-total">{t("read.of", { total })}</span>
    </>
  );
}

function FindTools() {
  const find = usePaper((paper) => ({ words: paper.find!.words, at: paper.find!.at, total: paper.find!.hits.length, busy: paper.find!.busy, more: paper.find!.more }), { words: "", at: 0, total: 0, busy: false, more: false });
  const [text, setText] = useState(find.words);
  const waiting = useRef(0);
  const own = useRef(find.words);
  // Asked for from outside, with what was selected.
  useLayoutEffect(() => {
    if (find.words !== own.current) {
      own.current = find.words;
      setText(find.words);
    }
  }, [find.words]);
  useEffect(() => () => clearTimeout(waiting.current), []);
  const go = (words: string) => {
    own.current = words;
    const paper = activePaper();
    if (paper) void search(paper, words);
  };
  const total = `${formatNumber(find.total)}${find.busy || find.more ? "+" : ""}`;
  return (
    <>
      <input className="ui-input find-field" type="text" autoComplete="off" spellCheck={false} aria-label={t("find.title")} placeholder={t("find.field")} value={text}
        onChange={(event) => {
          const words = event.target.value;
          setText(words);
          clearTimeout(waiting.current);
          waiting.current = window.setTimeout(() => go(words), 120);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const paper = activePaper();
          if (!paper || (event.key !== "Enter" && event.key !== "Escape")) return;
          event.preventDefault();
          event.stopPropagation();
          if (event.key === "Escape") return close(paper);
          clearTimeout(waiting.current);
          if (text !== paper.find?.words) go(text);
          else step(paper, event.shiftKey ? -1 : 1);
        }} />
      <span className="find-count" aria-live="polite">{find.total ? t("find.position", { at: find.at + 1, total }) : text.trim().length < 2 || find.busy ? "" : t("find.none")}</span>
      <Tool id="find.previous" label={`${t("find.previous")} (${formatShortcut("Shift+Enter")})`} /><Tool id="find.next" label={`${t("find.next")} (${formatShortcut("Enter")})`} />
      <Gap /><Tool id="find.pages" text={t("table.hitsShort")} /><Push /><Tool id="find.close" />
    </>
  );
}

/** One stop with Tab, and the arrows inside, as a toolbar should. */
function moveWithArrows(event: KeyboardEvent<HTMLDivElement>) {
  if ((event.target as Element).closest("[popover]")) return;
  if (event.key === "Escape") {
    event.preventDefault();
    activePaper()?.focus();
    return;
  }
  const direction = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  const from = event.target as HTMLElement;
  if (!direction || from instanceof HTMLInputElement) return;
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled),input")].filter((item) => !item.closest("[popover]") && item.checkVisibility());
  const at = stops.indexOf(from);
  if (at < 0) return;
  event.preventDefault();
  stops[(at + direction + stops.length) % stops.length].focus();
}
