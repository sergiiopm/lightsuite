import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FileName } from "@doclight/shell/FileName";
import { t, useLanguage } from "@/app/i18n";
import { edition, product } from "@/lib/product";
import { getFileName } from "@/files/path";
import { useStore } from "@/hooks/store";
import { useSettings } from "@/hooks/use-settings";
import { sessionFileName, type WorkbookSession } from "@/hooks/workbook-session";
import { isTauri } from "@/lib/is-tauri";
import { Icon, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, Popover } from "@/ui";
import { CommandItem, useCommand, useController } from "./context";
import { Mark } from "./Mark";
import { useReorder, type Reorder } from "./reorder";
import { minimize, onMaximizeButton, onMaximizedChange, requestClose, setMaximizeButton, toggleMaximize } from "./window";

export const folderOf = (path: string) => path.slice(0, -getFileName(path).length - 1);

function AppMenu() {
  const controller = useController();
  const [recent, setRecent] = useState(false);
  const { recentFiles } = useSettings();
  const label = t("shell.menu");
  return (
    <Menu label={label} onOpen={() => setRecent(false)} className="app-menu" trigger={(props) => (
      <button type="button" className="mark" aria-label={label} data-tip={label} onMouseDown={(event) => event.preventDefault()} {...props}><Mark size={22} /></button>
    )}>
      {recent ? (
        <>
          <MenuItem keepOpen onSelect={() => setRecent(false)}>{t("shell.back")}</MenuItem>
          <MenuSeparator />
          <MenuLabel>{t("shell.recent")}</MenuLabel>
          {recentFiles.map((path) => (
            <MenuItem key={path} title={path} className="recent" onSelect={() => void openRecent(controller, path)}><FileName name={getFileName(path)} /><small>{folderOf(path)}</small></MenuItem>
          ))}
          {recentFiles.length === 0 ? <p className="menu-empty">{t("shell.noRecent")}</p> : (
            <><MenuSeparator /><MenuItem onSelect={() => controller.settings.clearRecentFiles()}>{t("shell.clearRecent")}</MenuItem></>
          )}
        </>
      ) : (
        <>
          <CommandItem id="file.new" /><CommandItem id="file.open" />
          {isTauri() && <MenuItem keepOpen onSelect={() => setRecent(true)}>{t("shell.recent")}</MenuItem>}
          <MenuSeparator />
          <CommandItem id="file.save" /><CommandItem id="file.saveAs" /><CommandItem id="file.print" /><CommandItem id="file.close" />
          <MenuSeparator />
          <CommandItem id="file.csvOptions" /><CommandItem id="app.options" /><CommandItem id="app.about" />
        </>
      )}
    </Menu>
  );
}

/** One that is no longer there leaves the list. The manager says why it did not open. */
export async function openRecent(controller: ReturnType<typeof useController>, path: string): Promise<void> {
  const session = await controller.manager.openPath(path);
  if (!session) controller.settings.removeRecentFile(path);
}

function Tabs() {
  const controller = useController();
  const { manager } = controller;
  const { sessions, activeId } = useStore(manager.state);
  const row = useRef<HTMLDivElement>(null);
  const [crowded, setCrowded] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const reorder = useReorder((id, to) => manager.move(id, manager.sessions[to].id));
  const add = useCommand("file.new");
  useLayoutEffect(() => {
    const element = row.current!;
    const check = () => setCrowded(element.scrollWidth > element.clientWidth + 1);
    check();
    element.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const watch = new ResizeObserver(check);
    watch.observe(element);
    return () => watch.disconnect();
  }, [sessions, activeId]);
  return (
    <>
      <div className="tabs" role="tablist" aria-label={t("shell.tabs")} ref={row} data-tauri-drag-region
        onWheel={(event) => { event.currentTarget.scrollLeft += event.deltaY; }}
        onKeyDown={(event) => {
          const step = ({ ArrowRight: 1, ArrowLeft: -1 } as const)[event.key as "ArrowRight" | "ArrowLeft"];
          if (step) {
            event.preventDefault();
            manager.cycle(step);
            requestAnimationFrame(() => row.current?.querySelector<HTMLElement>("[aria-selected=true]")?.focus());
          } else if (event.key === "Delete" && activeId) {
            event.preventDefault();
            void manager.requestClose(activeId);
          }
        }}>
        {sessions.map((session) => (
          <Tab key={session.id} session={session} selected={session.id === activeId} reorder={reorder} onMenu={(x, y) => setMenu({ x, y })} />
        ))}
      </div>
      {crowded && (
        <Menu label={t("shell.allTabs")} className="tabs-menu" trigger={(props) => <IconButton label={t("shell.allTabs")} caret className="tabs-all" {...props} />}>
          {() => sessions.map((session) => (
            <MenuItem key={session.id} checked={session.id === activeId} onSelect={() => manager.activate(session.id)}><FileName name={sessionFileName(session.meta.get())} /></MenuItem>
          ))}
        </Menu>
      )}
      <IconButton icon="plus" label={t("shell.newTab")} shortcut={add.shortcut} className="new-tab" onClick={() => void controller.runCommand("file.new")} />
      <Popover open={menu !== null} onClose={() => setMenu(null)} anchor={menu ?? { x: 0, y: 0 }} role="menu" label={t("shell.tabs")}>
        <CommandItem id="file.save" /><CommandItem id="file.saveAs" />
        <MenuSeparator /><CommandItem id="file.close" />
      </Popover>
    </>
  );
}

function Tab({ session, selected, reorder, onMenu }: { session: WorkbookSession; selected: boolean; reorder: Reorder; onMenu(x: number, y: number): void }) {
  const { manager } = useController();
  const meta = useStore(session.meta);
  const { dirty, path } = meta.info;
  const name = sessionFileName(meta);
  const { onPointerDown, ...rest } = reorder;
  return (
    <div
      role="tab" className="tab" aria-selected={selected} tabIndex={selected ? 0 : -1} data-tip={path ?? name} data-tab-id={session.id}
      onPointerDown={(event) => onPointerDown(event, session.id)} {...rest}
      onMouseDown={(event) => {
        if (event.button > 1) return;
        event.preventDefault();
        if (event.button === 0) manager.activate(session.id);
      }}
      onAuxClick={(event) => { if (event.button === 1) void manager.requestClose(session.id); }}
      onContextMenu={(event) => {
        event.preventDefault();
        manager.activate(session.id);
        onMenu(event.clientX, event.clientY);
      }}
    >
      <FileName className="tab-name" name={name} />
      <span className="tab-end" data-dirty={dirty || undefined}>
        {dirty && <i className="tab-dot" role="img" aria-label={t("shell.unsaved")} />}
        <button type="button" className="tab-close" tabIndex={-1} aria-label={t("shell.closeTab", { name })}
          onMouseDown={(event) => { event.preventDefault(); event.stopPropagation(); }} onClick={() => void manager.requestClose(session.id)}><Icon name="x" /></button>
      </span>
    </div>
  );
}

function WindowButtons() {
  const [maximized, setMaximized] = useState(false);
  const [state, setState] = useState("idle");
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => onMaximizedChange(setMaximized), []);
  useEffect(() => onMaximizeButton(setState), []);
  useEffect(() => {
    const send = () => {
      const { x, y, width, height } = button.current!.getBoundingClientRect();
      setMaximizeButton({ x, y, width, height });
    };
    send();
    const watch = new ResizeObserver(send);
    watch.observe(document.documentElement);
    return () => watch.disconnect();
  }, []);
  return (
    <div className="window-buttons">
      <button type="button" tabIndex={-1} aria-label={t("shell.minimize")} onClick={minimize}><Icon name="min" /></button>
      <button ref={button} type="button" tabIndex={-1} data-state={state} aria-label={t(maximized ? "shell.restore" : "shell.maximize")} onClick={toggleMaximize}>
        <Icon name={maximized ? "restore" : "max"} />
      </button>
      <button type="button" tabIndex={-1} className="window-close" aria-label={t("shell.closeWindow")} onClick={requestClose}><Icon name="x" /></button>
    </div>
  );
}

export function TitleBar() {
  useLanguage();
  const name = edition(useStore(product));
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
