/** The curtain between the original and the result. One for all the pages. */
import { useLayoutEffect, useRef } from "react";
import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { backend } from "~/app/backend";
import { sizeOf } from "~/app/lost";
import { addLayer, addPress, type Leaf, type Reader } from "~/read/reader";
import { Glyph } from "~/shell/Glyph";
import { apply, curtain, shrinking } from "./shrink";

const cut = (leaf: Leaf, reader: Reader, part: number) => {
  const { layout, scroll } = reader;
  const x = layout.x + layout.col * part - scroll.scrollLeft;
  const left = layout.lefts[leaf.index] - scroll.scrollLeft;
  return Math.max(0, Math.min(layout.widths[leaf.index], x - left));
};
addLayer((leaf, paper, reader) => {
  const now = paper.mode === "shrink" ? shrinking.get() : null;
  const known = leaf.page.querySelector(":scope > .proof");
  if (!now) return known?.remove();
  const element = leaf.over("proof");
  element.hidden = !now.shown;
  if (!element.isConnected) leaf.page.append(element);
  if (!now.shown) return;
  element.style.clipPath = `inset(0 0 0 ${cut(leaf, reader, now.part)}px)`;
  const width = Math.min(3000, Math.round(reader.layout.widths[leaf.index] * devicePixelRatio));
  const src = backend.proof(paper.id, now.shown.token, leaf.index, width);
  if (element.dataset.src === src) return;
  element.dataset.src = src;
  const image = new Image();
  image.alt = "";
  image.draggable = false;
  image.src = src;
  void image.decode().then(() => { if (element.dataset.src === src) element.replaceChildren(image); }, () => { if (element.dataset.src === src) delete element.dataset.src; });
});
// Nothing else is for the pointer meanwhile.
addPress((_event, _leaf, paper) => paper.mode === "shrink");

export function Veil({ reader }: { reader: Reader }) {
  const now = useStore(shrinking);
  const veil = useRef<HTMLDivElement>(null);
  const place = () => {
    const at = shrinking.get();
    if (!at || !veil.current) return;
    const { layout, scroll } = reader;
    veil.current.style.transform = `translateX(${Math.round(layout.x + layout.col * at.part - scroll.scrollLeft)}px)`;
  };
  useLayoutEffect(place);
  useLayoutEffect(() => reader.onMove(place), [reader]);
  if (!now) return null;
  return (
    <div ref={veil} className="veil" role="slider" tabIndex={0} aria-label={t("shrink.curtain")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(now.part * 100)}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.dataset.off = String(event.clientX - event.currentTarget.getBoundingClientRect().left - 22);
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const { layout, scroll } = reader;
        curtain((event.clientX - Number(event.currentTarget.dataset.off) - scroll.getBoundingClientRect().left + scroll.scrollLeft - layout.x) / layout.col);
      }}
      onKeyDown={(event) => {
        const side = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        const down = { ArrowDown: 64, ArrowUp: -64, PageDown: reader.layout.H - 60, PageUp: 60 - reader.layout.H }[event.key];
        if (event.key === "Enter") void apply();
        else if (side) curtain(now.part + side * (event.shiftKey ? 0.1 : 0.01));
        else if (down) reader.scrollBy(down);
        else return;
        event.preventDefault();
      }}
      onWheel={(event) => { if (!event.ctrlKey) reader.scrollBy(event.deltaY); }}>
      <i><Glyph name="drag" /></i>
      <p className="was">{t("shrink.original")}{now.before !== null && <b>{sizeOf(now.before)}</b>}</p>
      <p className="is">{now.shown && !now.busy ? <>{t("shrink.result")}<b>{sizeOf(now.shown.bytes)}</b></> : t("shrink.working")}</p>
    </div>
  );
}
