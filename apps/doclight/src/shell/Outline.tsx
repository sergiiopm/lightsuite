import { useEffect, useRef, useState } from "react";
import { t, useLanguage } from "@/app/i18n";
import { activeDocument, documents, onRefresh, useQuiet, type OpenDocument } from "@/app/session";
import { useStore } from "@/app/store";
import { keepFocus } from "@/ui";
import { getOutline, type OutlineItem } from "@/editor/core";
import type { Node as PmNode } from "@tiptap/pm/model";

/** Room left over a heading after jumping to it. */
const ABOVE = 60;

const outlines = new WeakMap<PmNode, readonly OutlineItem[]>();
/** The outline of a long document takes a while, and scrolling asks for it all the time. */
function outlineOf({ editor: { state } }: OpenDocument): readonly OutlineItem[] {
  let outline = outlines.get(state.doc);
  if (!outline) outlines.set(state.doc, (outline = getOutline(state)));
  return outline;
}

const headingBox = ({ editor }: OpenDocument, pos: number) => (editor.view.nodeDOM(pos) as HTMLElement | null)?.getBoundingClientRect?.();

export function goToHeading(target: OpenDocument, index: number): void {
  const heading = getOutline(target.editor.state)[index];
  if (!heading) return;
  const { editor, element } = target;
  target.story?.close();
  editor.commands.setTextSelection(heading.pos + 1);
  editor.view.focus();
  const box = headingBox(target, heading.pos);
  if (box) element.scrollTop += box.top - element.getBoundingClientRect().top - ABOVE;
}

/** The heading of the cursor while it is in sight, and of the top of the window when it is not. */
function currentHeading(target: OpenDocument): number {
  const { editor, element } = target;
  const outline = outlineOf(target);
  if (!outline.length) return -1;
  const frame = element.getBoundingClientRect();
  const { from } = editor.state.selection;
  const before = (test: (pos: number) => boolean) => {
    let low = 0;
    let high = outline.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (test(outline[middle].pos)) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  };
  try {
    const caret = editor.view.coordsAtPos(from);
    if (caret.bottom > frame.top && caret.top < frame.bottom) return Math.max(0, before((pos) => pos <= from));
  } catch {
    // The text has just changed.
  }
  return Math.max(0, before((pos) => (headingBox(target, pos)?.top ?? Infinity) < frame.top + ABOVE + 30));
}

export function Outline() {
  useLanguage();
  const key = useStore(documents, ({ active }) => active);
  // Without positions, which move with every key.
  const items = useQuiet((target) => outlineOf(target).map(({ level, text, label }) => ({ level, text, label })), []);
  const [current, setCurrent] = useState(-1);
  const list = useRef<HTMLElement>(null);

  useEffect(() => {
    const target = activeDocument();
    if (!target) return;
    let handle = 0;
    let seen: unknown[] = [];
    const update = () => {
      handle = 0;
      setCurrent(currentHeading(target));
    };
    // Typing does not leave the heading. When it makes or removes one, `items` changes.
    const moved = () => {
      const { doc, selection } = target.editor.state;
      const typed = doc !== seen[0];
      if (!typed && selection.from === seen[1]) return;
      seen = [doc, selection.from];
      if (!typed) soon();
    };
    const soon = () => { handle ||= requestAnimationFrame(update); };
    soon();
    const stop = onRefresh(moved);
    target.element.addEventListener("scroll", soon, { passive: true });
    return () => {
      cancelAnimationFrame(handle);
      stop();
      target.element.removeEventListener("scroll", soon);
    };
  }, [key, items]);
  useEffect(() => { list.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" }); }, [current]);

  const top = Math.min(...items.map(({ level }) => level));
  return (
    <nav className="outline" ref={list} onMouseDown={keepFocus} aria-label={t("shell.outline")}>
      {items.length === 0 && <p>{t("shell.outlineEmpty")}</p>}
      {items.map(({ level, text, label }, index) => (
        <button key={index} type="button" aria-current={index === current ? "location" : undefined} style={{ paddingLeft: 18 + Math.min(4, level - top) * 14 }}
          onMouseDown={(event) => event.preventDefault()} onClick={() => goToHeading(activeDocument()!, index)}>
          {label ? `${label} ` : ""}{text}
        </button>
      ))}
    </nav>
  );
}
