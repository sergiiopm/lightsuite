/** The whole document as one thin line. It says what is on screen, where the headings are and where the words that are looked for are. */
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { formatNumber, t, useLanguage } from "@/app/i18n";
import { fromKeyboard } from "@/ui";
import { backend } from "~/app/backend";
import type { Head, Paper } from "~/app/paper";
import { onPulse } from "~/app/session";
import { Found } from "~/find/Found";
import { every, headAt, labelsOf } from "./headings";
import { heightOf, onLine } from "./layout";
import type { Reader } from "./reader";

/** Where the line is, from the left. */
const X = 26;
const clamp = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value));
const NONE: Head[] = [];

export function Line({ reader, paper }: { reader: Reader; paper: Paper }) {
  useLanguage();
  const line = useRef<HTMLElement>(null);
  const axis = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLDivElement>(null);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const [peek, setPeek] = useState<{ at: number; y: number } | null>(null);
  const [open, setOpen] = useState(false);
  const seen = useRef<{ layout: unknown; head: Head | null }>({ layout: null, head: null });
  const { layout } = reader;
  const { find } = paper;
  const heads = paper.heads();
  const count = paper.sheets.length;
  const head = headAt(heads, reader.at(layout.H * 0.3) + 0.02);
  seen.current = { layout, head };

  const mark = () => {
    const now = reader.layout;
    const [a, b] = [reader.at(0), reader.at(now.H)];
    let [y, high] = [onLine(now, a), onLine(now, b) - onLine(now, a)];
    if (high < 7) [y, high] = [clamp(now.top, y - (7 - high) / 2, onLine(now, paper.sheets.length) - 7), 7];
    Object.assign(marker.current!.style, { transform: `translateY(${Math.round(y)}px)`, height: `${Math.round(high)}px` });
  };
  useLayoutEffect(mark);
  useEffect(() => {
    const stops = [onPulse(redraw), reader.onMove(() => {
      mark();
      const next = headAt(paper.heads(), reader.at(reader.layout.H * 0.3) + 0.02);
      if (next !== seen.current.head || reader.layout !== seen.current.layout) redraw();
    })];
    return () => stops.forEach((stop) => stop());
  }, [reader, paper]);

  const labels = useMemo(() => (find ? [] : labelsOf(heads, head, { top: layout.top, step: layout.step, height: layout.H })), [heads, head, layout, find === null]);
  const rail = useMemo(() => {
    const low = Math.round(onLine(layout, count));
    const named = new Set(labels.map(({ y }) => Math.round(y)));
    const by = every(layout.step, 5);
    let ticks = "";
    for (let index = 0; index < count; index += by) {
      const y = Math.round(onLine(layout, index));
      if (!named.has(y)) ticks += `M${X + 1} ${y}h5v1h-5Z`;
    }
    ticks += `M${X + 1} ${low}h5v1h-5Z`;
    return { low, ticks };
  }, [layout, count, labels]);
  const hits = useMemo(() => {
    if (!find) return "";
    const rows = new Set(find.hits.map(({ at }) => Math.round(onLine(layout, at))));
    let path = [...rows].map((y) => `M${X - 11} ${y}h8v1h-8Z`).join("");
    const now = find.hits[find.at];
    if (now) path += `M${X - 15} ${Math.round(onLine(layout, now.at)) - 1}h12v3h-12Z`;
    return path;
  }, [find, layout]);
  // Files without headings have their page numbers instead.
  const numbers = !heads.length && !find ? every(layout.step, 20) : 0;
  const current = labels.some((label) => label.head === head) ? head : labels.findLast(({ head: other, low }) => !low && other.at <= (head?.at ?? 0))?.head ?? null;

  const yOf = (event: { clientY: number }) => event.clientY - line.current!.getBoundingClientRect().top;
  const atOf = (y: number) => clamp(0, (y - layout.top) / layout.step, count - 0.001);
  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button) return;
    event.preventDefault();
    const element = axis.current!;
    const { pointerId } = event;
    element.focus({ preventScroll: true });
    element.setPointerCapture(pointerId);
    element.dataset.held = "";
    setPeek(null);
    const start = yOf(event);
    if (start < onLine(layout, reader.at(0)) - 2 || start > onLine(layout, reader.at(layout.H)) + 2) reader.goTo(Math.floor(atOf(start)));
    const off = start - onLine(layout, reader.at(0));
    let going = false;
    const move = (next: PointerEvent) => {
      const y = yOf(next);
      if (!going && Math.abs(y - start) < 3) return;
      going = true;
      reader.scroll.scrollTop = heightOf(layout, clamp(0, (y - off - layout.top) / layout.step, count));
    };
    const end = () => {
      delete element.dataset.held;
      element.removeEventListener("pointermove", move);
      element.removeEventListener("lostpointercapture", end);
    };
    element.addEventListener("pointermove", move);
    element.addEventListener("lostpointercapture", end);
  };
  useEffect(() => {
    // The wheel moves the pages also from here.
    const element = line.current!;
    const wheel = (event: WheelEvent) => {
      if ((event.target as Element).closest(".found") || event.ctrlKey) return;
      event.preventDefault();
      reader.scrollBy(event.deltaY);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [reader]);

  return (
    <nav className="line" ref={line} aria-label={t("read.line")} data-open={open || undefined} style={{ width: layout.line }}
      onPointerEnter={() => setOpen(true)} onPointerLeave={() => { setOpen(false); setPeek(null); }}
      onFocus={() => { if (fromKeyboard()) setOpen(true); }} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <svg className="rail" aria-hidden="true">
        <path className="rail-line" d={`M${X} ${layout.top}h1V${rail.low + 1}h-1Z`} /><path className="rail-line" d={rail.ticks} />
        {labels.map(({ head: { title, at }, top, y, low }) => {
          const [from, to] = [Math.round(y) + 0.5, top + 8.5];
          return <path key={`${at} ${title}`} className="rail-lead" d={`M${X + 1} ${from}H${X + 6}${from === to ? "" : `L${X + 12} ${to}`}H${X + (low ? 25 : 13)}`} />;
        })}
        {numbers > 0 && Array.from({ length: Math.ceil(count / numbers) }, (_, index) => (index && numbers > 1 ? index * numbers - 1 : index * numbers)).filter((index) => index < count).map((index) => (
          <text key={index} x={X + 13} y={Math.round(onLine(layout, index)) + 4.5}>{formatNumber(index + 1)}</text>
        ))}
        <path className="rail-ink" d={hits} />
      </svg>
      <div className="marker" ref={marker} />
      <div className="axis" ref={axis} tabIndex={0} role="slider" aria-orientation="vertical" aria-label={t("read.page")} aria-valuemin={1} aria-valuemax={count} aria-valuenow={paper.now + 1}
        aria-valuetext={head ? t("read.pageAnd", { at: paper.now + 1, head: head.title }) : t("read.pageOf", { at: paper.now + 1 })}
        onPointerDown={down} onPointerMove={(event) => { if (axis.current!.dataset.held === undefined) setPeek({ at: atOf(yOf(event)), y: yOf(event) }); }} onPointerLeave={() => setPeek(null)}
        onKeyDown={(event) => {
          const { now } = paper;
          const to = { ArrowDown: now + 1, ArrowRight: now + 1, ArrowUp: now - 1, ArrowLeft: now - 1, PageDown: now + 10, PageUp: now - 10, Home: 0, End: count - 1 }[event.key];
          if (to === undefined || event.ctrlKey || event.altKey) return;
          event.preventDefault();
          reader.goTo(clamp(0, to, count - 1));
        }} />
      <Labels>
        {labels.map(({ head: item, top, low }) => (
          <button key={`${item.at} ${item.title}`} type="button" data-low={low || undefined} style={{ top }} tabIndex={-1} aria-current={item === current || undefined}
            onMouseDown={(event) => event.preventDefault()} onClick={() => reader.goTo(item.at)} onPointerEnter={() => setPeek({ at: item.at, y: top + 9 })}>
            <span>{item.title}</span>{item === current && head && head !== item && <i>{head.title}</i>}
          </button>
        ))}
      </Labels>
      {find && <Found paper={paper} reader={reader} />}
      {peek && <Peek paper={paper} at={peek.at} y={peek.y} heads={heads} line={line} left={layout.kind === "narrow" ? 298 : layout.line - 4} height={layout.H} />}
    </nav>
  );
}

/** One stop with Tab, and the arrows inside. */
function Labels({ children }: { children: React.ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const items = [...list.current!.querySelectorAll<HTMLElement>("button")];
    const stop = items.find((item) => item === document.activeElement) ?? items.find((item) => item.hasAttribute("aria-current")) ?? items[0];
    items.forEach((item) => { item.tabIndex = item === stop ? 0 : -1; });
  });
  return (
    <div className="labels" ref={list} onKeyDown={(event) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>("button")];
      items[clamp(0, items.indexOf(document.activeElement as HTMLElement) + step, items.length - 1)]?.focus();
    }}>{children}</div>
  );
}

const PEEK = 168;
function Peek({ paper, at, y, heads = NONE, left, height, line }: { paper: Paper; at: number; y: number; heads?: readonly Head[]; left: number; height: number; line: RefObject<HTMLElement | null> }) {
  const index = Math.floor(at);
  const sheet = paper.sheets[index];
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current!;
    element.style.top = `${clamp(10, y - element.offsetHeight / 2, height - element.offsetHeight - 10)}px`;
  });
  if (!sheet || !line.current) return null;
  const width = sheet.w > sheet.h ? 236 : PEEK;
  const head = headAt(heads, at + 0.001) ?? headAt(heads, index + 0.97);
  return (
    <div className="peek" ref={box} aria-hidden="true" style={{ left, width }}>
      <div className="peek-page" style={{ height: Math.min(320, (width * sheet.h) / sheet.w) }}><img key={sheet.id} alt="" src={backend.picture(paper.id, sheet.id, 480, sheet.turn)} /></div>
      <p><b>{formatNumber(index + 1)}</b><span>{head?.title}</span></p>
    </div>
  );
}
