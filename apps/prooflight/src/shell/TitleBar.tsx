/** Title bar of the suite, after Doclight's. To be shared once its beta is closed. */
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { t, useLanguage } from "@/app/i18n";
import { useStore } from "@/app/store";
import { FileName } from "@/shell/FileName";
import { Icon, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, Popover } from "@/ui";
import { backend, type RecentFile } from "~/app/backend";
import type { PaperView } from "~/app/paper";
import { closePaper, openPaths, openWithDialog } from "~/app/files";
import { activate, activePaper, getPaper, movePaper, papers } from "~/app/session";
import { pagesOf } from "~/table/sheets";
import { carry, ghostOf } from "~/table/table";
import { Mark } from "./Glyph";
import { CommandItem, shortcutOf } from "./Tool";

function AppMenu() {
  const [recent, setRecent] = useState<RecentFile[] | null>(null);
  const label = t("app.menu");
  return (
    <Menu label={label} onOpen={() => setRecent(null)} className="app-menu" trigger={(props) => (
      <button type="button" className="mark" aria-label={label} data-tip={label} onMouseDown={(event) => event.preventDefault()} {...props}><Mark size={22} /></button>
    )}>
      {recent ? (
        <>
          <MenuLabel>{t("app.recent")}</MenuLabel>
          {recent.map((file) => (
            <MenuItem key={file.path} title={file.path} className="recent" onSelect={() => void openPaths([file.path])}><FileName name={file.name} /><small>{file.folder}</small></MenuItem>
          ))}
          {recent.length === 0 && <p className="menu-empty">{t("app.noRecent")}</p>}
        </>
      ) : (
        <>
          <CommandItem id="file.open" /><CommandItem id="make.pictures" />
          <MenuItem keepOpen onSelect={() => void backend.recentFiles().catch(() => []).then(setRecent)}>{t("app.recent")}</MenuItem>
          <MenuSeparator />
          <CommandItem id="file.save" /><CommandItem id="file.saveAs" /><CommandItem id="file.reveal" />
          <MenuSeparator />
          <CommandItem id="file.print" /><CommandItem id="pages.pictures" />
          <MenuSeparator />
          <CommandItem id="scan" /><CommandItem id="lock.put" /><CommandItem id="lock.off" />
          <MenuSeparator />
          <CommandItem id="view.palette" /><CommandItem id="view.theme" />
        </>
      )}
    </Menu>
  );
}

/** Where the title ends, and a little more. */
const BAR = 56;
/** Follows the pointer one to one and moves the other tabs out of the way. */
function useReorder() {
  const drag = useRef<{ key: string; from: number; to: number; x: number; boxes: DOMRect[]; items: HTMLElement[]; moving: boolean } | null>(null);
  const clear = () => {
    for (const item of drag.current?.items ?? []) {
      item.style.transform = "";
      item.style.transition = "";
      item.toggleAttribute("data-dragging", false);
    }
    drag.current = null;
  };
  return {
    onPointerDown(event: ReactPointerEvent<HTMLElement>, key: string) {
      if (event.button !== 0 || (event.target as Element).closest(".tab-close")) return;
      const items = [...event.currentTarget.parentElement!.querySelectorAll<HTMLElement>("[role=tab]")];
      const from = items.indexOf(event.currentTarget);
      const paper = activePaper();
      const other = getPaper(key);
      if (paper && other && other !== paper && paper.may.pages && paper.mode === "read") {
        // Down to the page, it is to join it.
        carry(event.nativeEvent, paper, () => {
          clear();
          return { load: { kind: "tab", key }, ghost: ghostOf(other, other.sheets, other.view.title, pagesOf(other.sheets.length)) };
        }, undefined, ({ clientY }) => clientY > BAR);
      }
      drag.current = { key, from, to: from, x: event.clientX, boxes: items.map((item) => item.getBoundingClientRect()), items, moving: false };
    },
    onPointerMove(event: ReactPointerEvent<HTMLElement>) {
      const now = drag.current;
      if (!now) return;
      const { boxes, from, items } = now;
      const box = boxes[from];
      const dx = Math.max(boxes[0].left - box.left, Math.min(boxes.at(-1)!.right - box.right, event.clientX - now.x));
      if (!now.moving) {
        if (Math.abs(event.clientX - now.x) < 5 || items.length < 2) return;
        now.moving = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.toggleAttribute("data-dragging", true);
      }
      const center = box.left + box.width / 2 + dx;
      now.to = boxes.reduce((found, other, index) => (index < from ? center < other.left + other.width / 2 && index < found ? index : found
        : index > from && center > other.left + other.width / 2 ? index : found), from);
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      items.forEach((item, index) => {
        if (index === from) item.style.transform = `translateX(${dx}px)`;
        else {
          const shift = index > from && index <= now.to ? -box.width : index < from && index >= now.to ? box.width : 0;
          item.style.transition = still ? "" : "transform 160ms cubic-bezier(.77, 0, .175, 1)";
          item.style.transform = shift ? `translateX(${shift}px)` : "";
        }
      });
    },
    onPointerUp() {
      const now = drag.current;
      clear();
      if (now?.moving && now.to !== now.from) movePaper(now.key, now.to);
      else if (now?.moving) activate(now.key);
    },
    onPointerCancel: clear,
  };
}

function Tabs() {
  const { list, active } = useStore(papers);
  const row = useRef<HTMLDivElement>(null);
  const [crowded, setCrowded] = useState(false);
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const reorder = useReorder();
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
      <div className="tabs" role="tablist" aria-label={t("app.tabs")} ref={row} data-tauri-drag-region
        onWheel={(event) => { event.currentTarget.scrollLeft += event.deltaY; }}
        onKeyDown={(event) => {
          const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
          const at = list.findIndex(({ key }) => key === active);
          if (step) {
            event.preventDefault();
            activate(list[(at + step + list.length) % list.length].key, false);
            requestAnimationFrame(() => row.current?.querySelector<HTMLElement>("[aria-selected=true]")?.focus());
          } else if (event.key === "Delete") void closePaper();
        }}>
        {list.map((view) => (
          <Tab key={view.key} view={view} selected={view.key === active} reorder={reorder} onMenu={(x, y) => setMenu({ key: view.key, x, y })} />
        ))}
      </div>
      {crowded && (
        <Menu label={t("app.allTabs")} className="tabs-menu" trigger={(props) => <IconButton label={t("app.allTabs")} caret className="tabs-all" {...props} />}>
          {list.map((view) => <MenuItem key={view.key} checked={view.key === active} onSelect={() => activate(view.key)}><FileName name={view.title} /></MenuItem>)}
        </Menu>
      )}
      <IconButton icon="plus" label={t("app.newTab")} shortcut={shortcutOf("file.open")} className="new-tab" onClick={() => void openWithDialog()} />
      <Popover open={menu !== null} onClose={() => setMenu(null)} anchor={menu ?? { x: 0, y: 0 }} role="menu" label={t("app.tabs")}>
        <CommandItem id="file.save" /><CommandItem id="file.saveAs" /><CommandItem id="file.reveal" />
        <MenuSeparator /><CommandItem id="file.close" />
      </Popover>
    </>
  );
}

function Tab({ view, selected, reorder, onMenu }: {
  view: PaperView; selected: boolean; reorder: ReturnType<typeof useReorder>; onMenu(x: number, y: number): void;
}) {
  const { key, title, dirty, path } = view;
  const { onPointerDown, ...rest } = reorder;
  return (
    <div
      role="tab" className="tab" aria-selected={selected} tabIndex={selected ? 0 : -1} data-tip={path ?? title}
      onPointerDown={(event) => onPointerDown(event, key)} {...rest}
      onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); else if (event.button === 0) event.preventDefault(); }}
      onClick={(event) => { if (!(event.target as Element).closest(".tab-close")) activate(key); }}
      onAuxClick={(event) => { if (event.button === 1) void closePaper(key); }}
      onContextMenu={(event) => {
        event.preventDefault();
        activate(key);
        onMenu(event.clientX, event.clientY);
      }}
    >
      <FileName className="tab-name" name={title} />
      <span className="tab-end" data-dirty={dirty || undefined}>
        {dirty && <i className="tab-dot" role="img" aria-label={t("app.unsaved")} />}
        <button type="button" className="tab-close" tabIndex={-1} aria-label={t("app.closeTab", { name: title })} onMouseDown={(event) => { event.preventDefault(); event.stopPropagation(); }}
          onClick={() => void closePaper(key)}><Icon name="x" /></button>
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
      <button type="button" tabIndex={-1} aria-label={t("app.minimize")} onClick={() => void backend.minimize()}><Icon name="min" /></button>
      <button ref={button} type="button" tabIndex={-1} data-state={state} aria-label={t(maximized ? "app.restore" : "app.maximize")} onClick={() => void backend.toggleMaximize()}>
        <Icon name={maximized ? "restore" : "max"} />
      </button>
      <button type="button" tabIndex={-1} className="window-close" aria-label={t("app.closeWindow")} onClick={() => void backend.requestClose()}><Icon name="x" /></button>
    </div>
  );
}

export function TitleBar() {
  useLanguage();
  return (
    <header className="title" data-tauri-drag-region>
      <AppMenu />
      <Tabs />
      <div className="title-space" data-tauri-drag-region />
      <WindowButtons />
    </header>
  );
}
