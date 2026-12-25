import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { t, useLanguage } from "@/app/i18n";
import { getParts } from "@/editor/core";
import { fromKeyboard, keepFocus } from "@/ui";
import { useSettings } from "../settings/store";
import { getReviewItems, itemAt, type ReviewItem } from "./items";
import "./messages";
import { ChangeNote, CommentNote, DraftNote } from "./Note";
import { placeNotes } from "./place";
import "./review.css";
import { useMargin } from "./store";

type Entry = ReviewItem | { type: "draft"; key: "draft"; from: number; to: number };
interface Frame { entries: Entry[]; anchors: number[] }

const GAP = 14;
const NOTE_ROOM = 268;
const GUESS = 92;
const DOUBLE_CLICK = 350;
/** Notes this far from the window are drawn too. */
const MARGIN = 900;
const EMPTY: Frame = { entries: [], anchors: [] };

const NoteFrame = memo(function NoteFrame({ editor, entry, top, active, replying, measure }: {
  editor: Editor; entry: Entry; top: number | null; active: boolean; replying: boolean; measure: ResizeObserver;
}) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = ref.current!;
    measure.observe(element);
    return () => measure.unobserve(element);
  }, [measure]);
  return (
    <article
      ref={ref} data-key={entry.key} className="fx-note" data-active={active || undefined}
      data-resolved={(entry.type === "comment" && entry.comment.resolved) || undefined}
      style={top === null ? undefined : { transform: `translateY(${top}px)` }}
      onMouseDown={keepFocus}
      onClick={(event) => {
        if (active || entry.type === "draft" || (event.target as Element).closest("button,textarea,input") || getSelection()?.type === "Range") return;
        const { doc, tr } = editor.state;
        editor.view.dispatch(tr.setSelection(TextSelection.near(doc.resolve(entry.from))));
        editor.view.focus();
      }}
    >
      {entry.type === "comment" ? <CommentNote editor={editor} item={entry} replying={replying} active={active} />
        : entry.type === "change" ? <ChangeNote editor={editor} item={entry} active={active} /> : <DraftNote editor={editor} />}
    </article>
  );
});

function scrollerOf(element: HTMLElement): HTMLElement {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return document.documentElement;
}

/** The strip waits for the pointer, so the page does not move between two clicks nor while dragging a selection. */
function useSettledPointer(on: boolean): boolean {
  const [settled, setSettled] = useState(true);
  useEffect(() => {
    if (!on) return;
    let timer = 0;
    const down = (event: PointerEvent) => {
      clearTimeout(timer);
      if ((event.target as Element).closest?.(".ProseMirror")) setSettled(false);
    };
    const up = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => setSettled(true), DOUBLE_CLICK);
    };
    addEventListener("pointerdown", down, true);
    addEventListener("pointerup", up, true);
    addEventListener("pointercancel", up, true);
    return () => {
      clearTimeout(timer);
      removeEventListener("pointerdown", down, true);
      removeEventListener("pointerup", up, true);
      removeEventListener("pointercancel", up, true);
      setSettled(true);
    };
  }, [on]);
  return settled;
}

/**
 * Comments and tracked changes beside the text. Mount one per editor, anywhere: it draws in the
 * stage of the pages. When they do not fit, a mark at the edge of the page opens each one under the
 * page, in a strip that takes its room from it: over the page it would cover what is being edited.
 */
export default function MarginNotes({ editor, hidden = false }: { editor: Editor; hidden?: boolean }) {
  useLanguage();
  const stage = editor.view.dom.parentElement!;
  const { showResolved } = useSettings();
  const { draft, replying } = useMargin(editor);
  const [layer] = useState(() => {
    const element = document.createElement("div");
    element.className = "fx-margin";
    return element;
  });
  const [frame, setFrame] = useState(EMPTY);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [view, setView] = useState({ top: 0, bottom: 2000, narrow: false });
  const heights = useRef(new Map<string, number>());
  const [measured, remeasure] = useReducer((count: number) => count + 1, 0);
  const scroller = useRef<HTMLElement | null>(null);

  const measure = useMemo(() => new ResizeObserver((entries) => {
    let changed = false;
    for (const { target } of entries) {
      const element = target as HTMLElement;
      const height = element.offsetHeight;
      if (!height || heights.current.get(element.dataset.key!) === height) continue;
      heights.current.set(element.dataset.key!, height);
      changed = true;
    }
    if (changed) remeasure();
  }), []);
  useEffect(() => () => measure.disconnect(), [measure]);

  const read = useCallback(() => {
    if (editor.isDestroyed) return;
    const { state, view: page } = editor;
    const entries: Entry[] = getReviewItems(state, { resolved: showResolved });
    if (draft) {
      const at = entries.findIndex((entry) => entry.from > draft.from);
      entries.splice(at < 0 ? entries.length : at, 0, { type: "draft", key: "draft", ...draft });
    }
    const { top } = stage.getBoundingClientRect();
    const anchors = entries.map((entry) => {
      try {
        return Math.max(0, Math.round(page.coordsAtPos(Math.min(entry.from, state.doc.content.size), 1).top - top - 2));
      } catch {
        return 0;
      }
    });
    for (let index = 1; index < anchors.length; index += 1) anchors[index] = Math.max(anchors[index], anchors[index - 1]);
    setFrame((old) => (old.entries.length === 0 && entries.length === 0 ? old : { entries, anchors }));
    const { from, to } = state.selection;
    setActiveKey(draft ? "draft" : itemAt(entries as ReviewItem[], from, to)?.key ?? null);
  }, [editor, stage, draft, showResolved]);

  // Reading positions waits for the layout, and for a pause in the typing: each reading draws the
  // margin again, and then React walks the whole text to keep the selection.
  useEffect(() => {
    let handle = 0;
    let timer = 0;
    let typing = 0;
    let { parts, doc } = { parts: getParts(editor.state), doc: editor.state.doc };
    const soon = () => {
      cancelAnimationFrame(handle);
      handle = requestAnimationFrame(read);
    };
    const onTransaction = () => {
      const { state } = editor;
      const typed = state.doc !== doc && getParts(state) === parts;
      doc = state.doc;
      parts = getParts(state);
      clearTimeout(timer);
      if (typed) {
        const now = performance.now();
        typing ||= now;
        timer = window.setTimeout(() => {
          typing = 0;
          soon();
        }, Math.max(0, Math.min(120, typing + 500 - now)));
      } else soon();
    };
    editor.on("transaction", onTransaction);
    const resized = new ResizeObserver(soon);
    resized.observe(stage);
    read();
    return () => {
      editor.off("transaction", onTransaction);
      resized.disconnect();
      clearTimeout(timer);
      cancelAnimationFrame(handle);
    };
  }, [editor, stage, read]);

  useLayoutEffect(() => {
    stage.append(layer);
    const box = scrollerOf(stage);
    scroller.current = box;
    let handle = 0;
    const update = () => {
      handle = 0;
      const top = box.getBoundingClientRect().top - stage.getBoundingClientRect().top;
      stage.style.setProperty("--fx-half", `${stage.offsetWidth / 2}px`);
      const step = (value: number) => Math.round(value / 300) * 300;
      const next = {
        top: step(top - MARGIN), bottom: step(top + box.clientHeight + MARGIN),
        narrow: box.clientWidth < stage.offsetWidth + NOTE_ROOM + 16,
      };
      setView((old) => (old.top === next.top && old.bottom === next.bottom && old.narrow === next.narrow ? old : next));
    };
    const soon = () => { handle ||= requestAnimationFrame(update); };
    box.addEventListener("scroll", soon, { passive: true });
    const resized = new ResizeObserver(soon);
    resized.observe(box);
    resized.observe(stage);
    update();
    return () => {
      box.removeEventListener("scroll", soon);
      resized.disconnect();
      cancelAnimationFrame(handle);
      layer.remove();
    };
  }, [stage, layer]);

  // A new comment is drawn, with the focus, within the key that asked for it. The next letter is already for it,
  // and in the text it would replace the selection.
  useLayoutEffect(() => { if (draft) read(); }, [draft, read]);

  const { entries, anchors } = frame;
  const { narrow } = view;
  useLayoutEffect(() => {
    // The page moves aside only when there is something to show.
    stage.classList.toggle("fx-with-notes", entries.length > 0 && !narrow);
    return () => stage.classList.remove("fx-with-notes");
  }, [stage, entries.length > 0, narrow]);

  const active = entries.findIndex((entry) => entry.key === activeKey);
  const tops = useMemo(
    () => placeNotes(anchors, entries.map((entry) => heights.current.get(entry.key) ?? GUESS), active, GAP),
    [anchors, entries, active, measured],
  );
  // The notes slide when another one is chosen with the pointer, and never while typing.
  const lastActive = useRef(activeKey);
  const moves = lastActive.current !== activeKey && !fromKeyboard();
  useEffect(() => {
    lastActive.current = activeKey;
    if (!moves) return;
    layer.classList.add("fx-moving");
    const timer = setTimeout(() => layer.classList.remove("fx-moving"), 220);
    return () => clearTimeout(timer);
  }, [activeKey, moves, layer]);

  const settled = useSettledPointer(narrow);

  if (!entries.length) return null;
  const current = entries[active];
  const highlight = current?.type === "comment"
    ? `.dl-doc .dl-comment[data-comment="${current.comment.id}"]{background-color:var(--dl-comment-active,var(--note))}` : "";
  const render = (index: number, top: number | null) => {
    const entry = entries[index];
    return (
      <NoteFrame key={entry.key} editor={editor} entry={entry} top={top} active={index === active} measure={measure}
        replying={entry.type === "comment" && entry.comment.id === replying} />
    );
  };
  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === "Escape" && !event.defaultPrevented) editor.view.focus();
  };
  const margin = createPortal(
    <section aria-label={t("review.notes")} onKeyDown={onKeyDown}>
      {highlight && <style>{highlight}</style>}
      {narrow ? (
        <>
          {entries.map((entry, index) => {
            const top = anchors[index];
            if (top < view.top || top > view.bottom || (index > 0 && top - anchors[index - 1] < 4)) return null;
            return (
              <button key={entry.key} type="button" className="fx-marker" style={{ transform: `translateY(${top}px)` }}
                data-active={index === active || undefined} data-kind={entry.type}
                aria-label={entry.type === "comment" ? `${t("review.comment")}, ${entry.comment.author}` : t("review.notes")}
                onClick={() => {
                  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(entry.from))));
                  editor.view.focus();
                }} />
            );
          })}
        </>
      ) : entries.map((_, index) => (index === active || (tops[index] > view.top && tops[index] < view.bottom) ? render(index, tops[index]) : null))}
    </section>,
    layer,
  );
  return (
    <>
      {margin}
      {narrow && !hidden && active >= 0 && (settled || current.type === "draft") && (
        <section className="fx-dock" aria-label={t("review.notes")} onKeyDown={onKeyDown} onMouseDown={keepFocus}>{render(active, null)}</section>
      )}
    </>
  );
}
