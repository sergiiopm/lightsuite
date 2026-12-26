import { Fragment, useEffect, useRef, useState } from "react";
import { t, useLanguage } from "@/app/i18n";
import { activeDeck, useDeck } from "~/app/session";
import type { Deck } from "~/app/deck";
import type { Composition } from "~/app/model";
import { Picture } from "./drawing";
import { drag } from "~/order/drag";
import { slideGaps } from "~/order/script";
import { header, headersOf, moveSlides } from "~/order/sections";
import type { Section } from "~/app/model";
import { useStore } from "@/app/store";
import { View } from "~/zoom/View";
import { turnWheel, zoom } from "~/zoom/zoom";
import { Live } from "./live";
import { Marks } from "~/comments/Marks";
import { slidesWith, takeByKeys, useMarked } from "~/slides/marks";
import { deleteSlides } from "~/slides/clipboard";

/** A drawing that React only gives a place to. */
export function Frame({ html, size }: { html: string; size: readonly [number, number] }) {
  const place = useRef<HTMLSpanElement>(null);
  const picture = useRef<Picture | null>(null);
  useEffect(() => {
    const made = new Picture(size);
    picture.current = made;
    place.current!.append(made.host);
    return () => made.destroy();
  }, [size]);
  useEffect(() => picture.current?.set(html), [html, size]);
  return <span ref={place} aria-hidden="true" />;
}

const NAMES = { cover: "stage.cover", text: "stage.titleText", columns: "stage.columns", figure: "stage.figure", quote: "stage.quote", picture: "stage.picture", photo: "stage.photo", table: "stage.table" } as const;

function Compositions({ deck }: { deck: Deck }) {
  const { id, rev, composition, byHand } = useDeck(({ current, slide }) => ({ id: current, rev: slide?.rev, composition: slide?.composition, byHand: slide?.byHand ?? false }), { id: 0, rev: 0, composition: null, byHand: false });
  const [shown, setShown] = useState<{ id: number; list: { composition: string; html: string }[]; own: string }>({ id: 0, list: [], own: "" });
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stale = false;
    // They wait for a pause in the typing, and come almost at once with another slide.
    const timer = setTimeout(() => {
      void Promise.all([deck.previews(id), deck.draw(id)]).then(([list, own]) => { if (!stale) setShown({ id, list, own }); }, () => undefined);
    }, shown.id === id ? 250 : 30);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [deck, id, rev]);
  const choose = (value: Composition) => void deck.edit({ type: "compose", slide: id, composition: value });
  const cells = [
    ...(byHand && shown.id === id ? [{ key: "byHand", name: t("stage.byHand"), html: shown.own, on: true, run: () => undefined }] : []),
    ...shown.list.map((item) => ({
      key: item.composition, name: t(NAMES[item.composition as Composition]), html: item.html, on: !byHand && item.composition === composition, run: () => choose(item.composition as Composition),
    })),
  ];
  const chosen = Math.max(0, cells.findIndex(({ on }) => on));
  return (
    <div className="looks" role="radiogroup" aria-label={t("stage.compositions")} ref={row} onKeyDown={(event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const buttons = [...row.current!.querySelectorAll("button")];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(at + step + buttons.length) % buttons.length].focus();
    }}>
      {cells.map(({ key, name, html, on, run }, index) => (
        <button key={key} type="button" role="radio" aria-checked={on} tabIndex={index === chosen ? 0 : -1} data-look={key}
          onMouseDown={(event) => event.preventDefault()} onClick={() => { if (!on) run(); }}>
          <Frame html={html} size={deck.size} />{name}
        </button>
      ))}
    </div>
  );
}

/** Notes of a deck without a script. */
function Notes({ deck }: { deck: Deck }) {
  const { id, notes } = useDeck(({ current, slide }) => ({ id: current, notes: slide?.notes ?? "" }), { id: 0, notes: "" });
  return <NotesOf key={id} deck={deck} id={id} notes={notes} />;
}
function NotesOf({ deck, id, notes }: { deck: Deck; id: number; notes: string }) {
  const [value, setValue] = useState(notes);
  const known = useRef(notes);
  const now = useRef(notes);
  const pause = useRef(0);
  if (notes !== known.current) {
    // Undone, or changed by someone else.
    known.current = notes;
    now.current = notes;
    setValue(notes);
  }
  const commit = () => {
    clearTimeout(pause.current);
    if (now.current === known.current) return;
    const before = known.current;
    const sent = (known.current = now.current);
    // What was not taken is still to be sent.
    void deck.edit({ type: "notes", slide: id, text: sent }).then((done) => { if (!done && known.current === sent) known.current = before; });
  };
  const draft = useRef({ commit, close: () => undefined, pending: () => now.current !== known.current });
  draft.current.commit = commit;
  const leave = () => {
    commit();
    if (deck.draft === draft.current) deck.draft = null;
  };
  useEffect(() => leave, []);
  return (
    <label className="notes">
      <span>{t("stage.notes")}</span>
      <textarea value={value} placeholder={t("stage.notesEmpty")} rows={3}
        onFocus={() => { deck.draft?.close(); deck.draft = draft.current; }} onBlur={leave}
        onChange={(event) => {
          now.current = event.target.value;
          setValue(event.target.value);
          clearTimeout(pause.current);
          pause.current = window.setTimeout(commit, 900);
          deck.wrote();
        }} />
    </label>
  );
}

export function Stage({ deck }: { deck: Deck }) {
  useLanguage();
  const place = useRef<HTMLDivElement>(null);
  const live = useRef<Live | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const made = new Live(deck, t("stage.live"), setFailed);
    live.current = made;
    place.current!.append(made.element);
    made.update();
    return () => {
      made.destroy();
      made.element.remove();
      live.current = null;
    };
  }, [deck]);
  const state = useDeck(({ current, slide, chosen, drawing }) => `${current}/${slide?.rev}/${drawing}/${chosen.map(({ id, nth }) => `${id}.${nth}`)}`, "");
  useEffect(() => live.current?.update(), [state]);
  const damaged = useDeck(({ slide }) => slide?.damaged ?? false, false);
  const zoomed = useStore(zoom, ({ level }) => level !== null);
  const [w, h] = deck.size;
  return (
    <div className="show" data-zoomed={zoomed || undefined} onWheel={({ nativeEvent }) => turnWheel(nativeEvent)} onPointerDown={(event) => { if (event.target === event.currentTarget) deck.pick(null); }}>
      <div className="show-in" style={{ ["--ratio" as string]: w / h }}>
        <View width={w}><div className="show-live" ref={place} hidden={failed}><Marks deck={deck} /></div></View>
        {failed && <p className="show-failed" style={{ aspectRatio: `${w} / ${h}` }}>{t(damaged ? "stage.damaged" : "stage.failed")}</p>}
        {deck.scripted ? <Compositions deck={deck} /> : !damaged && <Notes deck={deck} />}
      </div>
    </div>
  );
}

/** The keys of a list of slides. */
export function moveByKeys(deck: Deck, event: React.KeyboardEvent): void {
  if (event.target instanceof HTMLInputElement) return;
  const { order, current } = deck;
  const at = order.indexOf(current);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + 5, PageUp: at - 5, Home: 0, End: order.length - 1 }[event.key];
  if (takeByKeys(deck, event, to)) return event.preventDefault();
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  if (to === undefined) {
    if (event.key === "Delete" && order.length > 1) deleteSlides(deck);
    else return;
  } else deck.go(order[Math.max(0, Math.min(order.length - 1, to))]);
  event.preventDefault();
}

/** Slides of a deck without a script. Drawn when they come near. */
export function Thumbs({ deck }: { deck: Deck }) {
  useLanguage();
  const { order, current, sections } = useDeck((value) => ({ order: value.order, current: value.current, sections: value.sections }), { order: [], current: 0, sections: [] });
  const list = useRef<HTMLOListElement>(null);
  /** The keys are in the list, also when the slide that had them has just gone. */
  const mine = useRef(false);
  useEffect(() => {
    const button = list.current!.querySelector<HTMLElement>("[aria-current]");
    button?.scrollIntoView({ block: "nearest" });
    if (mine.current && (document.activeElement === document.body || list.current!.contains(document.activeElement))) button?.focus({ preventScroll: true });
  }, [current, order]);
  return (
    <ol className="thumbs" ref={list} aria-label={t("app.slides")} onFocus={() => { mine.current = true; }} onBlur={(event) => { if (event.relatedTarget && !list.current!.contains(event.relatedTarget)) mine.current = false; }} onKeyDown={(event) => moveByKeys(deck, event)}>
      {order.map((id, index) => (
        <Fragment key={id}>
          {headersOf(sections, id).map((section) => <SectionRow key={`${section.id}-${section.name}`} deck={deck} section={section} />)}
          <Thumb deck={deck} id={id} index={index} current={id === current} />
        </Fragment>
      ))}
    </ol>
  );
}
export function SectionRow({ deck, section }: { deck: Deck; section: Section }) {
  const place = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const made = header(deck, section, () => place.current!.closest<HTMLElement>(".thumbs, .read")!);
    place.current!.append(made);
    return () => made.remove();
  }, [deck, section.id, section.name]);
  return <li className="sec-row" ref={place} />;
}
/** Taken by hand to another place. */
function takeSlide(deck: Deck, id: number, press: React.PointerEvent<HTMLElement>): void {
  const row = press.currentTarget;
  const list = row.closest<HTMLElement>(".thumbs")!;
  drag(press.nativeEvent, list, () => {
    row.dataset.away = "";
    return { gaps: slideGaps(deck, list, 40, (spot) => { const ids = slidesWith(deck, id); if (ids.length < 2) deck.go(id); moveSlides(deck, ids, spot); }), end: () => delete row.dataset.away };
  });
}
/** The drawing of a slide of a list, from when it comes near. */
function useDrawing(deck: Deck, id: number, rev: number | undefined, place: { readonly current: HTMLElement | null }): string {
  const [near, setNear] = useState(false);
  const [html, setHtml] = useState("");
  useEffect(() => {
    const watch = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { root: place.current!.closest(".thumbs, .read"), rootMargin: "400px" });
    watch.observe(place.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let stale = false;
    // The slide one is looking at goes first.
    const timer = setTimeout(() => void deck.draw(id).then((drawn) => { if (!stale) setHtml(drawn); }, () => undefined), 30);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [deck, id, rev, near]);
  return html;
}
/** In the place of one that cannot be read. */
const Broken = ({ size: [w, h] }: { size: readonly [number, number] }) => <span className="slide-broken" style={{ aspectRatio: `${w} / ${h}` }}>{t("stage.broken")}</span>;
/** A slide in the place of its text. */
export function Mini({ deck, id, name }: { deck: Deck; id: number; name: string }) {
  const { rev, damaged } = useDeck(({ slides }) => ({ rev: slides.get(id)?.rev ?? 0, damaged: slides.get(id)?.damaged ?? false }), { rev: 0, damaged: false });
  const place = useRef<HTMLSpanElement>(null);
  const html = useDrawing(deck, id, rev, place);
  return <span className="mini" ref={place} role="img" aria-label={damaged ? t("stage.damaged") : name}>{damaged ? <Broken size={deck.size} /> : <Frame html={html} size={deck.size} />}</span>;
}
function Thumb({ deck, id, index, current }: { deck: Deck; id: number; index: number; current: boolean }) {
  const { rev, title, hidden, damaged } = useDeck(({ slides }) => ({ rev: slides.get(id)?.rev, damaged: slides.get(id)?.damaged ?? false, hidden: slides.get(id)?.hidden ?? false, title: slides.get(id)?.title.map(({ text }) => text).join("").replace(/\v/g, " ") ?? "" }), { rev: 0, title: "", hidden: false, damaged: false });
  const place = useRef<HTMLButtonElement>(null);
  const html = useDrawing(deck, id, rev, place);
  const marked = useMarked(deck, id);
  return (
    <li className="thumb">
      <button ref={place} onPointerDown={(event) => takeSlide(deck, id, event)} type="button" data-marked={marked || undefined} aria-pressed={marked || undefined} data-hidden={hidden || undefined} aria-current={current || undefined} tabIndex={current ? 0 : -1} aria-label={`${t("app.slideName", { at: index + 1 })}. ${damaged ? t("stage.broken") : title || t("app.untitled")}${hidden ? `. ${t("app.hiddenSlide")}` : ""}`} onClick={() => activeDeck()?.go(id)}>
        <i>{index + 1}</i>{damaged ? <Broken size={deck.size} /> : <Frame html={html} size={deck.size} />}
      </button>
    </li>
  );
}
