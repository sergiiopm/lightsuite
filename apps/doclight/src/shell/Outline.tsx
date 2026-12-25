import { useEffect, useRef, useState } from "react";
import { t, useLanguage } from "@/app/i18n";
import { activeDocument, documents, useActive, type OpenDocument } from "@/app/session";
import { useStore } from "@/app/store";
import { getOutline } from "@/editor/core";

/** Room left over a heading after jumping to it. */
const ABOVE = 60;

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
  const outline = getOutline(editor.state);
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
  const items = useActive(({ editor }) => getOutline(editor.state).map(({ level, text, label }) => ({ level, text, label })), []);
  const selection = useActive(({ editor }) => editor.state.selection.from, 0);
  const [current, setCurrent] = useState(-1);
  const list = useRef<HTMLElement>(null);

  useEffect(() => {
    const target = activeDocument();
    if (!target) return;
    let handle = 0;
    const update = () => {
      handle = 0;
      setCurrent(currentHeading(target));
    };
    const soon = () => { handle ||= requestAnimationFrame(update); };
    soon();
    target.element.addEventListener("scroll", soon, { passive: true });
    return () => {
      cancelAnimationFrame(handle);
      target.element.removeEventListener("scroll", soon);
    };
  }, [key, items, selection]);
  useEffect(() => { list.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" }); }, [current]);

  const top = Math.min(...items.map(({ level }) => level));
  return (
    <nav className="outline" ref={list} aria-label={t("shell.outline")}>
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
