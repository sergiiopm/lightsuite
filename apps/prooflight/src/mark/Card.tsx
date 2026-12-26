/** What a note says, beside it. */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { Button } from "@/ui";
import { fromKeyboard } from "@/ui/input-mode";
import type { Rect } from "~/app/model";
import type { Paper } from "~/app/paper";
import { usePaper } from "~/app/session";
import type { Reader } from "~/read/reader";
import { boxOf, nameOfKind, noteName } from "./layers";
import { css, heldOf, hold, isFresh, theirs, TINTS, unnote, type Tint } from "./marks";
import { setPrefs } from "~/app/prefs";

const WIDE = 270;
export function Card({ paper, reader }: { paper: Paper; reader: Reader }) {
  usePaper(({ held, doc }) => [held, doc.revision], [null, 0]);
  const other = useStore(theirs);
  const note = heldOf(paper);
  if (note && note.kind !== "ink") return <Ours key={note.id} {...{ paper, reader, id: note.id }} />;
  if (other?.paper !== paper) return null;
  const { note: box, sheet } = other;
  return (
    <Placed reader={reader} sheet={sheet} rect={box.rects[0] ?? box.rect} label={noteName(nameOfKind(box.kind))}>
      <p className="card-who">{box.author || noteName(nameOfKind(box.kind))}</p>
      {box.text && <p className="card-text">{box.text}</p>}
      <div className="card-foot"><Button disabled={!paper.may.note} onClick={() => void unnote(paper)}>{t("mark.remove")}</Button></div>
    </Placed>
  );
}
function Ours({ paper, reader, id }: { paper: Paper; reader: Reader; id: number }) {
  const note = paper.doc.notes.find((one) => one.id === id)!;
  const [text, setText] = useState(note.text);
  const typed = useRef(false);
  const now = () => paper.doc.notes.find((one) => one.id === id);
  return (
    <Placed reader={reader} sheet={note.sheet} rect={note.kind === "comment" ? boxOf(note) : note.rects.at(-1)!} label={noteName(note.kind)}>
      <textarea autoFocus={!note.text} rows={3} value={text} placeholder={t("mark.write")} aria-label={t("mark.write")}
        onChange={(event) => {
          setText(event.target.value);
          const last = now();
          // A note that has just been put and what is said in it are one step, and so is all that is typed at once.
          if (last) void paper.edit({ do: "note", note: { ...last, text: event.target.value } }, typed.current || isFresh(paper, id));
          typed.current = true;
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" && !(event.key === "Enter" && event.ctrlKey)) return;
          event.preventDefault();
          event.stopPropagation();
          hold(paper, null);
          paper.focus();
        }} />
      <div className="card-foot">
        {note.kind === "highlight" && (Object.keys(TINTS) as Tint[]).map((tint) => {
          const color = TINTS[tint].map((value) => value / 255) as [number, number, number];
          return (
            <button key={tint} type="button" className="tint" aria-label={t(`mark.${tint}`)} data-tip={t(`mark.${tint}`)} aria-pressed={css(note.color) === css(color)} style={{ background: css(color) }}
              onClick={() => { setPrefs({ tint }); const last = now(); if (last) void paper.edit({ do: "note", note: { ...last, color } }); }} />
          );
        })}
        <i className="push" />
        <Button onClick={() => void unnote(paper)}>{t("mark.remove")}</Button>
      </div>
    </Placed>
  );
}
/** Goes with the page and stays inside the window. */
function Placed({ reader, sheet, rect, label, children }: { reader: Reader; sheet: number; rect: Rect; label: string; children: ReactNode }) {
  const card = useRef<HTMLDivElement>(null);
  const [instant] = useState(fromKeyboard);
  const place = () => {
    const leaf = reader.shown.find((one) => one.sheet.id === sheet);
    const element = card.current;
    if (!element) return;
    element.hidden = !leaf?.frame;
    if (!leaf?.frame) return;
    const { layout, scroll } = reader;
    const box = reader.box(leaf, rect);
    const top = layout.tops[leaf.index] - scroll.scrollTop + (box.y + box.h) * leaf.scale + 8;
    const left = layout.lefts[leaf.index] - scroll.scrollLeft + (box.x + box.w) * leaf.scale + 12;
    const high = element.offsetHeight;
    const above = layout.tops[leaf.index] - scroll.scrollTop + box.y * leaf.scale - high - 8;
    Object.assign(element.style, { left: `${Math.max(8, Math.min(left, layout.W - WIDE - 16))}px`, top: `${top + high > layout.H - 8 && above > 8 ? above : top}px` });
  };
  useLayoutEffect(place);
  useLayoutEffect(() => reader.onMove(place), [reader, sheet]);
  return <div ref={card} className="card" data-instant={instant || undefined} role="dialog" aria-label={label}>{children}</div>;
}
