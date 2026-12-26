import { useEffect, useRef, useState } from "react";
import { t, useLanguage } from "@/app/i18n";
import { useStore } from "@/app/store";
import { Popover, Select } from "@/ui";
import { backend } from "~/app/backend";
import type { Deck } from "~/app/deck";
import type { LayoutView, Theme } from "~/app/model";
import { useDeck } from "~/app/session";
import { Tool } from "~/shell/Tool";
import { bringFonts, measure } from "~/stage/drawing";
import { Frame } from "~/stage/Stage";
import { opened, pictureOf } from "./open";
import { PictureDialog } from "./PictureDialog";

export function LooksTools() {
  useLanguage();
  const scripted = useDeck((deck) => deck.scripted, true);
  return <div className="tool-group" data-gap="">{!scripted && <Tool id="slide.layout" />}<Tool id="looks.open" /></div>;
}
/** Only while a picture is taken, at the end of the bar, so nothing moves. */
export function PictureTools() {
  useLanguage();
  const taken = useDeck((deck) => pictureOf(deck) !== null, false);
  if (!taken) return null;
  return <div className="tool-group picture-tools" data-gap=""><Tool id="picture.edit" /><Tool id="picture.replace" /></div>;
}

const close = () => opened.set(null);
/** Its button, or the bar when what is taken leaves no room for it. */
const toolOf = (id: string) => ({ current: [...document.querySelectorAll(`.bar [data-command="${id}"]`)].find((button) => button.checkVisibility()) ?? document.querySelector(".bar") });

export function Looks() {
  useLanguage();
  const now = useStore(opened);
  const [last, setLast] = useState(now);
  if (now && now !== last) setLast(now);
  // What it had is still there while it fades out.
  const shown = now ?? last;
  return (
    <>
      {now?.kind === "picture" && <PictureDialog key={`${now.slide}/${now.id}/${now.nth}`} {...now} onClose={close} />}
      <Popover open={now?.kind === "looks"} onClose={close} anchor={toolOf("looks.open")} role="dialog" label={t("looks.open")} className="look-pop">
        {shown?.kind === "looks" && <LooksOf deck={shown.deck} />}
      </Popover>
      <Popover open={now?.kind === "layouts"} onClose={close} anchor={toolOf(shown?.kind === "layouts" && shown.way === "change" ? "slide.layout" : "slide.new")} role="dialog" className="layout-pop"
        label={t(shown?.kind === "layouts" && shown.way === "change" ? "layouts.changeTitle" : "layouts.insert")}>
        {shown?.kind === "layouts" && <Layouts key={`${shown.slide}/${shown.way}`} deck={shown.deck} slide={shown.slide} way={shown.way} />}
      </Popover>
    </>
  );
}

const sameTheme = (one: Theme, two: Theme) => one.colors.join() === two.colors.join() && one.fonts.join() === two.fonts.join();

/** Fonts that come with Windows or with Office. A deck may have others, which stay in its list. */
const FONTS = [
  "Arial", "Bahnschrift", "Calibri", "Cambria", "Candara", "Consolas", "Constantia", "Corbel", "Franklin Gothic Medium", "Georgia", "Segoe UI", "Segoe UI Black", "Tahoma", "Times New Roman",
  "Trebuchet MS", "Verdana",
];

function LooksOf({ deck }: { deck: Deck }) {
  const { id, rev } = useDeck(({ current, slide }) => ({ id: current, rev: slide?.rev }), { id: 0, rev: 0 });
  const [theme, setTheme] = useState<Theme | null>(null);
  const [cards, setCards] = useState<[string, Theme, string][]>([]);
  useEffect(() => {
    let stale = false;
    void deck.query(async () => {
      const looks = await backend.looks(deck.id, id);
      return [await backend.theme(deck.id), await Promise.all(looks.map(async ([name, look, html]): Promise<[string, Theme, string]> => [name, look, (await measure(html)).html]))] as const;
    }).then(([now, list]) => {
      if (stale) return;
      setTheme(now);
      setCards(list);
    }, () => undefined);
    return () => { stale = true; };
  }, [deck, id, rev]);
  /** Changes of the same color go together in the history. */
  const joins = useRef("");
  const change = (next: Theme, what = "") => {
    setTheme(next);
    void deck.edit({ type: "theme", theme: next }, what !== "" && what === joins.current);
    joins.current = what;
  };
  if (!theme) return <div className="look-wait" />;
  const fonts = (value: string) => [...new Set([value, ...FONTS])].sort((one, two) => one.localeCompare(two)).map((font) => ({ value: font, label: font }));
  const setFont = (at: 0 | 1) => (font: string) => change({ ...theme, fonts: at ? [theme.fonts[0], font] : [font, theme.fonts[1]] });
  return (
    <>
      <div className="look-grid" role="radiogroup" aria-label={t("looks.list")}>
        {cards.map(([name, look, html]) => (
          <button key={name} type="button" role="radio" aria-checked={sameTheme(look, theme)} data-theme-look={name} onClick={() => change(look)}>
            <Frame html={html} size={deck.size} />{t(`looks.${name}` as "looks.market")}
          </button>
        ))}
      </div>
      <h3>{t("looks.colors")}</h3>
      <div className="look-colors">
        {theme.colors.slice(0, 10).map((color, at) => {
          const label = at < 4 ? t(`looks.color${at}` as "looks.color0") : t("looks.accent", { number: at - 3 });
          return <Swatch key={at} label={label} color={color} onChange={(value) => change({ ...theme, colors: theme.colors.map((old, index) => (index === at ? value : old)) }, `color${at}`)} />;
        })}
      </div>
      <h3>{t("looks.fonts")}</h3>
      <div className="look-fonts">
        <Select inline label={t("looks.titles")} value={theme.fonts[0]} options={fonts(theme.fonts[0])} onChange={setFont(0)} />
        <Select inline label={t("looks.body")} value={theme.fonts[1]} options={fonts(theme.fonts[1])} onChange={setFont(1)} />
      </div>
    </>
  );
}
/** The picker says every color it passes over. The deck gets the one where it rests. */
function Swatch({ label, color, onChange }: { label: string; color: string; onChange(value: string): void }) {
  const [value, setValue] = useState(color);
  const pause = useRef(0);
  useEffect(() => setValue(color), [color]);
  useEffect(() => () => clearTimeout(pause.current), []);
  return (
    <input type="color" aria-label={label} title={label} value={`#${value}`} onChange={(event) => {
      const next = event.target.value.slice(1).toUpperCase();
      setValue(next);
      clearTimeout(pause.current);
      pause.current = window.setTimeout(() => onChange(next), 200);
    }} />
  );
}

function Layouts({ deck, slide, way }: { deck: Deck; slide: number; way: "insert" | "change" }) {
  const [list, setList] = useState<{ layout: LayoutView; html: string }[] | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stale = false;
    void deck.query(async () => {
      const [all, own] = await backend.layouts(deck.id, slide, way === "change");
      return [await Promise.all(all.map(async ([layout, html]) => {
        if (way === "change") return { layout, html: (await measure(html)).html };
        await bringFonts(html);
        return { layout, html };
      })), own] as const;
    }).then(([all, own]) => {
      if (stale) return;
      setList(all);
      setCurrent(own);
    }, () => { if (!stale) setList([]); });
    return () => { stale = true; };
  }, [deck, slide, way]);
  useEffect(() => { if (list) (grid.current?.querySelector<HTMLElement>("[data-own]") ?? grid.current?.querySelector("button"))?.focus(); }, [list]);
  if (!list) return <div className="look-wait" />;
  if (!list.length) return <p className="layout-none">{t("layouts.none")}</p>;
  const choose = async (part: string) => {
    close();
    if (way === "change") {
      if (part !== current) await deck.edit({ type: "layout", slide, layout: part });
    } else await deck.edit({ type: "insert", slide: deck.newSlideId(), layout: part, after: slide });
  };
  return (
    <div className="layout-grid" ref={grid} onKeyDown={(event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 3, ArrowUp: -3 }[event.key];
      if (!step) return;
      event.preventDefault();
      const buttons = [...grid.current!.querySelectorAll("button")];
      buttons[Math.max(0, Math.min(buttons.length - 1, buttons.indexOf(document.activeElement as HTMLButtonElement) + step))].focus();
    }}>
      {list.map(({ layout: { part, name }, html }) => (
        <button key={part} type="button" data-layout={part} data-own={part === current || undefined} aria-current={way === "change" && part === current ? true : undefined} onClick={() => void choose(part)}>
          <Frame html={html} size={deck.size} /><span>{name}</span>
        </button>
      ))}
    </div>
  );
}
