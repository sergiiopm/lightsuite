/** What this window has while presenting: the slide alone, or the script for who presents. */
import { useEffect, useLayoutEffect, useRef, type MouseEvent } from "react";
import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { Button } from "@/ui";
import { plain } from "~/app/model";
import { Picture } from "~/stage/drawing";
import { blankTo, ended } from "./run";
import { isStill } from "./motion";
import { leave, presenting, type Show, type ShowView } from "./show";
import { linkIn, shyPointer, Surface } from "./surface";

export function Present() {
  const show = useStore(presenting);
  return show && <Showing show={show} />;
}
/** Buttons never take the focus from the keys of the presentation. */
const quiet = { onMouseDown: (event: MouseEvent) => event.preventDefault() };

function Showing({ show }: { show: Show }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const state = useStore(show.state);
  const { run, view, frame } = state;
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.focus();
    const stop = shyPointer(element);
    return () => {
      stop();
      element.close();
      show.deck.focus();
    };
  }, [show]);
  return (
    <dialog ref={dialog} className="present" data-theme="dark" tabIndex={-1} aria-label={t("app.present")} data-view={view ?? undefined}
      data-at={frame && !frame.end ? frame.number : undefined} data-blank={run.blank ?? undefined}
      onCancel={(event) => { event.preventDefault(); leave(); }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Tab" || ((event.key === "Enter" || event.key === " ") && (event.target as Element).closest("button"))) return;
        // Nothing of the browser either, such as looking for a text or going back.
        if (show.press(event.nativeEvent) || event.key.length > 1 || event.ctrlKey) if (!event.altKey) event.preventDefault();
      }}>
      {view === "slide" && <Alone show={show} state={state} />}
      {view === "script" && <Presenter show={show} state={state} />}
      {run.typed && <div className="present-typed" role="status">{t("show.goTo", { number: run.typed })}</div>}
      <div className="ui-hidden" aria-live="polite">{ended(run) ? t("stage.end") : t("app.slide", { at: run.at + 1, total: run.order.length })}</div>
    </dialog>
  );
}

function Alone({ show, state: { frame } }: { show: Show; state: ShowView }) {
  const place = useRef<HTMLDivElement>(null);
  const surface = useRef<Surface | null>(null);
  useEffect(() => {
    const made = new Surface(show.deck.size);
    surface.current = made;
    place.current!.append(made.element);
    return () => made.destroy();
  }, [show]);
  useEffect(() => { if (frame) void surface.current!.show(frame); }, [frame]);
  return (
    <>
      <div ref={place} className="present-all" onClick={(event) => {
        const to = linkIn(event.nativeEvent);
        if (to) show.follow(to);
        else show.step(1);
      }} onContextMenu={(event) => { event.preventDefault(); show.step(-1); }} />
      <div className="present-tools" {...quiet}><Button onClick={() => show.toggleView()}>{t("show.script")}</Button><Button onClick={leave}>{t("show.end")}</Button></div>
    </>
  );
}

const two = (value: number) => String(value).padStart(2, "0");
export function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return `${hours ? `${hours}:${two(minutes)}` : minutes}:${two(seconds % 60)}`;
}
function Clock({ show }: { show: Show }) {
  const face = useRef<HTMLButtonElement>(null);
  const since = useStore(show.started);
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      const passed = Date.now() - since;
      face.current!.textContent = clock(passed + 20);
      timer = window.setTimeout(tick, 1000 - (passed % 1000));
    };
    tick();
    return () => clearTimeout(timer);
  }, [since]);
  return <button ref={face} type="button" className="present-clock" aria-label={t("show.clock")} data-tip={t("show.clock")} onClick={() => show.started.set(Date.now())} />;
}

function Presenter({ show, state: { run, frame, next, screens } }: { show: Show; state: ShowView }) {
  const { deck } = show;
  const roll = useRef<HTMLDivElement>(null);
  const over = ended(run);
  const still = isStill(deck.slides.get(run.order[run.at]));
  const current = run.order[Math.min(run.at, run.order.length - 1)];
  // What is said now is always at the same height, so the eyes do not travel.
  useLayoutEffect(() => {
    const element = roll.current!;
    const place = () => {
      const now = element.querySelector<HTMLElement>("[aria-current]");
      if (now) element.scrollTop = now.offsetTop - element.clientHeight * 0.26;
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(element);
    return () => watch.disconnect();
  }, [current]);
  return (
    <div className="desk">
      <header {...quiet}>
        <Clock show={show} />
        <span className="present-where">{over ? t("stage.end") : t("app.slide", { at: run.at + 1, total: run.order.length })}</span>
        {!screens?.audience && <span className="present-alone">{t("show.alone")}</span>}
        {still && !over && <span className="present-alone">{t("show.still")}</span>}
        <i />
        <Button aria-pressed={run.blank === "black"} data-tip={`${t("show.blankTip")} (B)`} onClick={() => show.move(blankTo(run, "black"))}>{t("show.blank")}</Button>
        {screens?.audience ? <Button onClick={() => show.swap()}>{t("show.swap")}</Button> : <Button data-tip={`${t("show.slide")} (V)`} onClick={() => show.toggleView()}>{t("show.slide")}</Button>}
        <Button onClick={leave}>{t("show.end")}</Button>
      </header>
      <div className="present-roll" ref={roll}>
        {run.order.filter((id) => !run.hidden.has(id) || id === current).map((id) => {
          const slide = deck.slides.get(id);
          const at = run.order.indexOf(id);
          return (
            <p key={id} aria-current={id === current || undefined} data-past={(at < run.at && id !== current) || undefined} data-silent={slide?.notes.trim() ? undefined : ""} onClick={() => show.go(id)}>
              {slide?.notes.trim() || plain(slide?.title ?? []).replace(/\v/g, " ") || t("app.slideName", { at: at + 1 })}
            </p>
          );
        })}
      </div>
      <aside>
        <h2>{run.blank ? t(run.blank === "black" ? "show.nowBlack" : "show.nowWhite") : t("show.now")}</h2>
        <Small show={show} html={frame?.html ?? ""} blank={over ? "black" : run.blank} name={t("show.now")} />
        <h2>{next === null ? t("show.last") : t("show.next")}</h2>
        <Small show={show} html={next ?? ""} empty={next === null} name={t("show.next")} />
      </aside>
    </div>
  );
}
function Small({ show, html, blank, empty, name }: { show: Show; html: string; blank?: string | null; empty?: boolean; name: string }) {
  const place = useRef<HTMLDivElement>(null);
  const picture = useRef<Picture | null>(null);
  useEffect(() => {
    const made = new Picture(show.deck.size, name);
    picture.current = made;
    place.current!.append(made.host);
    return () => made.destroy();
  }, [show, name]);
  useEffect(() => { picture.current!.set(html); }, [html]);
  return <div ref={place} className="present-small" data-blank={blank ?? undefined} data-empty={empty || undefined} style={{ aspectRatio: `${show.deck.size[0]} / ${show.deck.size[1]}` }} />;
}
