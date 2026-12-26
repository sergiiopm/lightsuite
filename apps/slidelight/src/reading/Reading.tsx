import { Fragment, useEffect, useRef, useState } from "react";
import { t, useLanguage } from "@/app/i18n";
import { useStore } from "@/app/store";
import { sameShape as sameThing, type Deck } from "~/app/deck";
import type { Picked, Read, ReadLine } from "~/app/model";
import { prefs, setPrefs } from "~/app/prefs";
import { useDeck } from "~/app/session";
import { drag } from "~/order/drag";
import { slideGaps } from "~/order/script";
import { headersOf, moveSlides } from "~/order/sections";
import { THINGS } from "~/script/things";
import { Glyph } from "~/shell/Glyph";
import { slidesWith, useMarked } from "~/slides/marks";
import { Mini, SectionRow, Thumbs, moveByKeys } from "~/stage/Stage";
import "./locales";
import { isFooter, isTrusted, judge, judged, load, readOf, shown } from "./reads";

/** The slides of a deck of others, or what they say when that can be trusted. */
export function Side({ deck }: { deck: Deck }) {
  useLanguage();
  useStore(judged);
  const reading = useStore(prefs, (value) => value.reading);
  useEffect(() => void judge(deck), [deck]);
  const trusted = isTrusted(deck);
  // For the moment that it takes to know. One list and then another would be worse than nothing.
  if (trusted === null && reading) return <div className="side" />;
  if (!trusted) return <Thumbs deck={deck} />;
  return (
    <div className="side">
      <div className="side-head" role="group" aria-label={t("reading.side")}>
        {([true, false] as const).map((value) => (
          <button key={String(value)} type="button" aria-pressed={reading === value} onClick={() => setPrefs({ reading: value })}>{t(value ? "reading.script" : "reading.slides")}</button>
        ))}
      </div>
      {reading ? <Reading deck={deck} /> : <Thumbs deck={deck} />}
    </div>
  );
}
/** Whether what is seen beside the slide is a script, which takes more room than the slides. */
export function useReading(deck: Deck | undefined): boolean {
  useStore(judged);
  const reading = useStore(prefs, (value) => value.reading);
  return reading && deck !== undefined && !deck.scripted && isTrusted(deck) === true;
}

function Reading({ deck }: { deck: Deck }) {
  const { order, current, sections } = useDeck((value) => ({ order: value.order, current: value.current, sections: value.sections }), { order: [], current: 0, sections: [] });
  const page = useRef<HTMLOListElement>(null);
  const mine = useRef(false);
  useEffect(() => {
    const block = page.current!.querySelector<HTMLElement>("[aria-current]");
    if (!block) return;
    const [seen, own] = [page.current!.getBoundingClientRect(), block.getBoundingClientRect()];
    // One that is taller than the page stays where it is being read.
    if (own.top < seen.top ? own.bottom < seen.top + 60 : own.bottom > seen.bottom) block.scrollIntoView({ block: own.height > seen.height ? "start" : "nearest" });
    if (mine.current && (document.activeElement === document.body || page.current!.contains(document.activeElement))) block.focus({ preventScroll: true });
  }, [current, order]);
  return (
    <div className="script">
      <ol className="script-page read" ref={page} aria-label={t("reading.label")} onFocus={() => { mine.current = true; }}
        onBlur={(event) => { if (event.relatedTarget && !page.current!.contains(event.relatedTarget)) mine.current = false; }} onKeyDown={(event) => moveByKeys(deck, event)}>
        {order.map((id, index) => (
          <Fragment key={id}>
            {headersOf(sections, id).map((section) => <SectionRow key={`${section.id}-${section.name}`} deck={deck} section={section} />)}
            <Block deck={deck} id={id} index={index} current={id === current} />
          </Fragment>
        ))}
      </ol>
    </div>
  );
}

/** Width of the margin with the numbers, where a slide is taken by hand. */
const MARGIN = 62;
const NOBODY: readonly Picked[] = [];

function Block({ deck, id, index, current }: { deck: Deck; id: number; index: number; current: boolean }) {
  const { rev, hidden, notes } = useDeck(({ slides }) => { const slide = slides.get(id); return { rev: slide?.rev, hidden: slide?.hidden ?? false, notes: slide?.notes ?? "" }; }, { rev: 0, hidden: false, notes: "" });
  const chosen = useDeck((value) => (value.current === id ? value.chosen : NOBODY), NOBODY);
  const [read, setRead] = useState<Read | undefined>(() => readOf(deck, id));
  useEffect(() => {
    let stale = false;
    // What was read before stays until there is something newer.
    void load(deck, id).then(() => {
      if (stale) return;
      setRead((old) => readOf(deck, id) ?? old);
      requestAnimationFrame(() => page.current?.dispatchEvent(new Event("drawn", { bubbles: true })));
    }, () => undefined);
    return () => { stale = true; };
  }, [deck, id, rev]);
  const page = useRef<HTMLLIElement>(null);
  const go = (shape?: Picked) => {
    // Letters that are being taken to copy them are not a click.
    if (!document.getSelection()?.isCollapsed) return;
    deck.go(id);
    if (shape) deck.pick(shape);
  };
  const line = (part: ReadLine, name: "ti" | "li", nth: number) => {
    const shape = part.id === undefined ? undefined : { id: part.id, nth: part.nth! };
    return (
      <p key={`${name}${nth}`} className={name} data-list={name === "li" ? "none" : undefined} data-level={name === "li" && part.level ? Math.min(part.level, 4) : undefined} data-at={shape && `${shape.id}.${shape.nth}.${part.para}`}
        data-taken={(shape && chosen.some((item) => sameThing(item, shape))) || undefined}
        onClick={(event) => { event.stopPropagation(); go(shape); }} onDoubleClick={() => { if (shape) void deck.canvas?.open(id, shape, part.para); }}>{shown(part.text)}</p>
    );
  };
  const marked = useMarked(deck, id);
  const poor = read?.verdict === "poor";
  return (
    <li ref={page} className={`blk${current ? " cur" : ""}${hidden ? " skip" : ""}`} data-slide={id} data-marked={marked || undefined} aria-current={current || undefined} tabIndex={current ? 0 : -1}
      aria-label={`${t("app.slideName", { at: index + 1 })}${hidden ? `. ${t("app.hiddenSlide")}` : ""}`}
      onClick={() => go()}
      onPointerDown={(event) => {
        const block = event.currentTarget;
        if (event.clientX > block.getBoundingClientRect().left + MARGIN) return;
        // Neither letters nor another slide are taken on the way.
        event.preventDefault();
        const list = block.closest<HTMLElement>(".read")!;
        drag(event.nativeEvent, list, () => {
          block.classList.add("away");
          return { gaps: slideGaps(deck, list, 25, (spot) => { const ids = slidesWith(deck, id); if (ids.length < 2) deck.go(id); moveSlides(deck, ids, spot); }), end: () => block.classList.remove("away") };
        }, () => block.focus({ preventScroll: true }));
      }}>
      {poor ? <Mini deck={deck} id={id} name={t("reading.poor")} /> : (
        <>
          {read?.title.map((part, nth) => line(part, "ti", nth))}
          {read && !read.title.length && <p className="ti nil">{t("app.untitled")}</p>}
          {read?.lines.filter(({ text }) => !isFooter(deck, text)).map((part, nth) => line(part, "li", nth))}
          {read && (read.things.length > 0 || read.labels > 0) && (
            <div className="things">
              {read.things.map((thing) => {
                const { icon, name } = THINGS[thing.kind] ?? THINGS.other;
                return <button key={`${thing.id}.${thing.nth}`} type="button" tabIndex={-1} onClick={(event) => { event.stopPropagation(); deck.go(id); deck.pick(thing); }}><Glyph name={icon} /><span>{thing.name || name()}</span></button>;
              })}
              {read.labels > 0 && <button type="button" tabIndex={-1} onClick={(event) => { event.stopPropagation(); deck.go(id); }}><Glyph name="shape" /><span>{t("reading.labels", { count: read.labels })}</span></button>}
            </div>
          )}
        </>
      )}
      {notes && <p className="no">{notes}</p>}
    </li>
  );
}
