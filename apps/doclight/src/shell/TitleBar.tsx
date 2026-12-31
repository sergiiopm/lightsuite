import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { backend, type RecentFile } from "@/app/backend";
import { closeDocument, newDocument, openPaths } from "@/app/files";
import { guest, setSpot } from "@/app/guest";
import { t, useLanguage } from "@/app/i18n";
import { activate, documents, getDocument, moveDocument, type DocumentView } from "@/app/session";
import { edition, product } from "@/app/product";
import { useStore } from "@/app/store";
import { otherWindows } from "@/app/window-list";
import { sendDocument } from "@/app/windows";
import { Icon, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, Popover } from "@/ui";
import { Mark } from "@/ui/Mark";
import { modals } from "@/ui/modal";
import { FileName } from "./FileName";
import { CommandItem, shortcutOf } from "./Tool";

function AppMenu() {
  const [recent, setRecent] = useState<RecentFile[] | null>(null);
  const label = t("shell.menu");
  return (
    <Menu label={label} onOpen={() => setRecent(null)} className="app-menu" trigger={(props) => (
      <button type="button" className="mark" aria-label={label} data-tip={label} onMouseDown={(event) => event.preventDefault()} {...props}><Mark size={22} /></button>
    )}>
      {recent ? (
        <>
          <MenuLabel>{t("shell.recent")}</MenuLabel>
          {recent.map((file) => (
            <MenuItem key={file.path} title={file.path} className="recent" onSelect={() => void openPaths([file.path])}><FileName name={file.name} /><small>{file.folder}</small></MenuItem>
          ))}
          {recent.length === 0 ? <p className="menu-empty">{t("shell.noRecent")}</p> : (
            <><MenuSeparator /><MenuItem onSelect={() => void backend.clearRecent()}>{t("shell.clearRecent")}</MenuItem></>
          )}
        </>
      ) : (
        <>
          <CommandItem id="file.new" /><CommandItem id="file.open" />
          <MenuItem keepOpen onSelect={() => void backend.recentFiles().catch(() => []).then(setRecent)}>{t("shell.recent")}</MenuItem>
          <CommandItem id="file.templates" />
          <MenuSeparator />
          <CommandItem id="file.save" /><CommandItem id="file.saveAs" /><CommandItem id="file.pdf" /><CommandItem id="file.print" />
          <MenuSeparator />
          <CommandItem id="file.merge" /><CommandItem id="page.setup" /><CommandItem id="tools.wordCount" /><CommandItem id="file.settings" />
        </>
      )}
    </Menu>
  );
}

/** How far out of the bar a tab becomes a window. The same as to take one out again that came from another window, in `joining.rs`. */
const AWAY = 24;

const MOVES = "transform 160ms cubic-bezier(.77, 0, .175, 1)";
const isStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Box { left: number; width: number }
const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value));

const middle = ({ left, width }: Box) => left + width / 2;

/** Moves a tab by `dx` and the others out of its way, for it to be the one number `to`. */
function slide(items: HTMLElement[], boxes: Box[], from: number, dx: number, to: number): void {
  const { width } = boxes[from];
  const still = isStill();
  items.forEach((item, index) => {
    if (index === from) item.style.transform = `translateX(${dx}px)`;
    else {
      const shift = index > from && index <= to ? -width : index < from && index >= to ? width : 0;
      item.style.transition = still ? "" : MOVES;
      item.style.transform = shift ? `translateX(${shift}px)` : "";
    }
  });
}

/**
 * Follows the pointer one to one and moves the other tabs out of the way. Pulled out of the bar it goes on in a window
 * of its own, which is already under the pointer. A tab that is alone moves its window.
 */
function useReorder() {
  const drag = useRef<{ key: string; from: number; to: number; x: number; y: number; bar: DOMRect; boxes: DOMRect[]; items: HTMLElement[]; moving: boolean } | null>(null);
  const clear = () => {
    for (const item of drag.current?.items ?? []) {
      item.style.transform = "";
      item.style.transition = "";
      item.toggleAttribute("data-dragging", false);
    }
    drag.current = null;
  };
  /** Gives it to a window if the pointer is out of the bar. */
  const pullOut = ({ clientX: x, clientY: y, pointerType }: ReactPointerEvent<HTMLElement>): boolean => {
    const { key, bar, boxes, from, items, ...start } = drag.current!;
    // Windows only takes from here what the mouse began. With a finger or a pen there is the menu of the tab.
    if (pointerType !== "mouse" || items.length < 2 || Math.max(bar.top - y, y - bar.bottom, -x, x - innerWidth) <= AWAY) return false;
    clear();
    // There it is the first tab, and the pointer has it by the same place.
    void sendDocument(key, { held: { x: bar.left + start.x - boxes[from].left, y: start.y, name: getDocument(key)?.view.title ?? "" } });
    return true;
  };
  return {
    onPointerDown(event: ReactPointerEvent<HTMLElement>, key: string) {
      if (event.button !== 0 || (event.target as Element).closest(".tab-close")) return;
      const row = event.currentTarget.parentElement!;
      const items = [...row.querySelectorAll<HTMLElement>("[role=tab]")];
      const from = items.indexOf(event.currentTarget);
      drag.current = {
        key, from, to: from, x: event.clientX, y: event.clientY, bar: row.getBoundingClientRect(), boxes: items.map((item) => item.getBoundingClientRect()), items, moving: false,
      };
      // From the start, because a quick hand is already out of the tab at its first move.
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event: ReactPointerEvent<HTMLElement>) {
      const now = drag.current;
      if (!now) return;
      const { boxes, from, items } = now;
      const box = boxes[from];
      const { clientX: x, clientY: y } = event;
      if (event.pointerType === "mouse") {
        if (!(event.buttons & 1)) return clear();
        if (items.length < 2) {
          if (Math.hypot(x - now.x, y - now.y) < 5) return;
          clear();
          return void backend.drag({ x: now.x, y: now.y, name: getDocument(now.key)?.view.title ?? "" });
        }
      }
      if (pullOut(event)) return;
      const dx = Math.max(boxes[0].left - box.left, Math.min(boxes.at(-1)!.right - box.right, x - now.x));
      if (!now.moving) {
        if (Math.abs(x - now.x) < 5 || items.length < 2) return;
        now.moving = true;
        event.currentTarget.toggleAttribute("data-dragging", true);
      }
      // By the edge that goes first, because the middle of a wide tab never gets past that of a narrow one at the end.
      now.to = boxes.reduce((found, other, index) => (index < from ? box.left + dx < middle(other) && index < found ? index : found
        : index > from && box.right + dx > middle(other) ? index : found), from);
      slide(items, boxes, from, dx, now.to);
    },
    onPointerUp(event: ReactPointerEvent<HTMLElement>) {
      const now = drag.current;
      // Of a quick pull, or on a busy PC, only its end may come, with no move before it.
      if (!now || pullOut(event)) return;
      clear();
      if (now.moving && now.to !== now.from) moveDocument(now.key, now.to);
    },
    onPointerCancel: clear,
  };
}

/** From here to each end of the bar, it scrolls towards the tabs that are out of sight. */
const EDGE = 36;

/**
 * The tab of another window that the mouse has over this bar. Its document is not here yet: the tab is drawn after the
 * others, goes with the pointer one to one, and they leave it the place where it would stay. The pointer comes from
 * Rust, because the mouse belongs to the other window.
 */
function useGuest(row: RefObject<HTMLDivElement | null>, list: DocumentView[]): string | null {
  const name = useStore(guest, (value) => value?.name ?? null);
  const turn = useStore(guest, (value) => value?.turn);
  useLayoutEffect(() => {
    if (turn === undefined) return;
    const bar = row.current!;
    const items = [...bar.querySelectorAll<HTMLElement>(".tab")];
    const from = items.length - 1;
    const tab = items[from];
    // Without what they are being moved by, and from the start of the bar however it is scrolled.
    const boxes = items.map(({ offsetLeft, offsetWidth }): Box => ({ left: offsetLeft - items[0].offsetLeft, width: offsetWidth }));
    let frame = 0;
    const place = () => {
      const { x, held, dropped } = guest.get()!;
      const dx = clamp(x - held + bar.scrollLeft - boxes[from].left, -boxes[from].left, 0);
      // By its start, because a wide tab never has its middle before that of a narrow one.
      const to = boxes.filter((box, index) => index < from && middle(box) < boxes[from].left + dx).length;
      slide(items, boxes, from, dx, to);
      setSpot(to);
      if (!dropped) return;
      // To its place, where it waits for its document.
      tab.style.transition = isStill() ? "" : MOVES;
      tab.style.transform = to === from ? "" : `translateX(${boxes[to].left - boxes[from].left}px)`;
    };
    /** How much past the start of an edge the pointer is, while there is something to scroll there. */
    const pull = () => {
      const { x, dropped } = guest.get()!;
      const { left, right } = bar.getBoundingClientRect();
      const past = clamp(x < left + EDGE ? x - left - EDGE : x > right - EDGE ? x - right + EDGE : 0, -EDGE, EDGE);
      const isAtEnd = past < 0 ? bar.scrollLeft <= 0 : bar.scrollLeft >= bar.scrollWidth - bar.clientWidth - 1;
      return dropped || isAtEnd ? 0 : past;
    };
    const scroll = (since: number, from: number) => {
      frame = requestAnimationFrame((now) => {
        frame = 0;
        const past = guest.get() ? pull() : 0;
        if (!past) return;
        // By time and not by frame, to go as fast on every screen.
        const next = from + past * 14 * Math.min(0.05, Math.max(0, now - since) / 1000);
        bar.scrollLeft = next;
        place();
        scroll(now, next);
      });
    };
    const move = () => {
      if (!guest.get()) return;
      place();
      if (!frame && pull()) scroll(performance.now(), bar.scrollLeft);
    };
    move();
    void backend.guestShown().catch(() => undefined);
    const stop = guest.subscribe(move);
    return () => {
      stop();
      cancelAnimationFrame(frame);
      // If it stays, or another one came or went, each tab is already where it is seen. If not, they go back.
      const instant = documents.get().list !== list;
      for (const item of items) {
        if (instant) item.style.transition = "";
        item.style.transform = "";
      }
    };
  }, [turn, list]);
  return name;
}

/** Tells Rust where a tab can be let go: from the first one to the buttons of the window. Not under a dialog. */
function useBar(row: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const send = () => {
      const title = row.current!.parentElement!;
      const { top, bottom } = title.getBoundingClientRect();
      const x = row.current!.getBoundingClientRect().left;
      const width = title.querySelector(".window-buttons")!.getBoundingClientRect().left - x;
      void backend.setBar(modals.get() ? null : { x, y: top, width, height: bottom - top }).catch(() => undefined);
    };
    send();
    const stop = modals.subscribe(send);
    const watch = new ResizeObserver(send);
    watch.observe(document.documentElement);
    return () => {
      stop();
      watch.disconnect();
    };
  }, []);
}

function Tabs() {
  const { list, active } = useStore(documents);
  const others = useStore(otherWindows);
  const row = useRef<HTMLDivElement>(null);
  const [crowded, setCrowded] = useState(false);
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const reorder = useReorder();
  const guestName = useGuest(row, list);
  useBar(row);
  useLayoutEffect(() => {
    const element = row.current!;
    const check = () => setCrowded(element.scrollWidth > element.clientWidth + 1);
    check();
    element.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const watch = new ResizeObserver(check);
    watch.observe(element);
    return () => watch.disconnect();
  }, [list, active]);
  return (
    <>
      <div className="tabs" role="tablist" aria-label={t("shell.tabs")} ref={row} data-tauri-drag-region
        onWheel={(event) => { event.currentTarget.scrollLeft += event.deltaY; }}
        onKeyDown={(event) => {
          const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
          const at = list.findIndex(({ key }) => key === active);
          if (step) {
            event.preventDefault();
            activate(list[(at + step + list.length) % list.length].key, false);
            requestAnimationFrame(() => row.current?.querySelector<HTMLElement>("[aria-selected=true]")?.focus());
          } else if (event.key === "Delete") void closeDocument();
        }}>
        {list.map((view) => (
          <Tab key={view.key} view={view} selected={view.key === active} reorder={reorder} onMenu={(x, y) => setMenu({ key: view.key, x, y })} />
        ))}
        {guestName !== null && <div className="tab" data-dragging data-guest aria-hidden><FileName className="tab-name" name={guestName} /><span className="tab-end" /></div>}
      </div>
      {crowded && (
        <Menu label={t("shell.allTabs")} className="tabs-menu" trigger={(props) => <IconButton label={t("shell.allTabs")} caret className="tabs-all" {...props} />}>
          {list.map((view) => <MenuItem key={view.key} checked={view.key === active} onSelect={() => activate(view.key)}><FileName name={view.title} /></MenuItem>)}
        </Menu>
      )}
      <IconButton icon="plus" label={t("shell.newTab")} shortcut={shortcutOf("file.new")} className="new-tab" onClick={() => void newDocument()} />
      <Popover open={menu !== null} onClose={() => setMenu(null)} anchor={menu ?? { x: 0, y: 0 }} role="menu" label={t("shell.tabs")} className="tabs-menu">
        <CommandItem id="file.save" /><CommandItem id="file.saveAs" /><CommandItem id="file.reveal" />
        {(list.length > 1 || others.length > 0) && <MenuSeparator />}
        {list.length > 1 && <CommandItem id="window.new" />}
        {others.length === 1 ? <CommandItem id="window.other" /> : others.map(({ label, title }) => (
          <MenuItem key={label} onSelect={() => void sendDocument(menu?.key ?? null, { window: label })}>
            <span className="to-window">{t("shell.toWindow")}<FileName name={title} /></span>
          </MenuItem>
        ))}
        <MenuSeparator /><CommandItem id="file.close" />
      </Popover>
    </>
  );
}

function Tab({ view, selected, reorder, onMenu }: {
  view: DocumentView; selected: boolean; reorder: ReturnType<typeof useReorder>; onMenu(x: number, y: number): void;
}) {
  const { key, title, dirty, path } = view;
  const { onPointerDown, ...rest } = reorder;
  return (
    <div
      role="tab" className="tab" aria-selected={selected} tabIndex={selected ? 0 : -1} data-tip={path ?? title}
      onPointerDown={(event) => onPointerDown(event, key)} {...rest}
      onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); else if (event.button === 0) activate(key); if (event.button === 0) event.preventDefault(); }}
      onAuxClick={(event) => { if (event.button === 1) void closeDocument(key); }}
      onContextMenu={(event) => {
        event.preventDefault();
        activate(key);
        onMenu(event.clientX, event.clientY);
      }}
    >
      <FileName className="tab-name" name={title} />
      <span className="tab-end" data-dirty={dirty || undefined}>
        {dirty && <i className="tab-dot" role="img" aria-label={t("shell.unsaved")} />}
        <button type="button" className="tab-close" tabIndex={-1} aria-label={t("shell.closeTab", { name: title })} onMouseDown={(event) => { event.preventDefault(); event.stopPropagation(); }}
          onClick={() => void closeDocument(key)}><Icon name="x" /></button>
      </span>
    </div>
  );
}

function WindowButtons() {
  const [maximized, setMaximized] = useState(false);
  const [state, setState] = useState("idle");
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => backend.onMaximizedChange(setMaximized), []);
  useEffect(() => backend.onMaximizeButton(setState), []);
  useEffect(() => {
    // Windows shows its snap layouts over this area, so it has to know where it is.
    const send = () => {
      const { x, y, width, height } = button.current!.getBoundingClientRect();
      void backend.setMaximizeButton({ x, y, width, height }).catch(() => undefined);
    };
    send();
    const watch = new ResizeObserver(send);
    watch.observe(document.documentElement);
    return () => watch.disconnect();
  }, []);
  return (
    <div className="window-buttons">
      <button type="button" tabIndex={-1} aria-label={t("shell.minimize")} onClick={() => void backend.minimize()}><Icon name="min" /></button>
      <button ref={button} type="button" tabIndex={-1} data-state={state} aria-label={t(maximized ? "shell.restore" : "shell.maximize")} onClick={() => void backend.toggleMaximize()}>
        <Icon name={maximized ? "restore" : "max"} />
      </button>
      <button type="button" tabIndex={-1} className="window-close" aria-label={t("shell.closeWindow")} onClick={() => void backend.requestClose()}><Icon name="x" /></button>
    </div>
  );
}

export function TitleBar() {
  useLanguage();
  const name = useStore(product, edition);
  return (
    <header className="title" data-tauri-drag-region>
      <AppMenu />
      <Tabs />
      <div className="title-space" data-tauri-drag-region />
      {name && <span className="edition" data-tauri-drag-region>{name}</span>}
      <WindowButtons />
    </header>
  );
}
