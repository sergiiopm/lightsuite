import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "@/app/i18n";
import type { SheetMeta } from "@/engine/contract";
import * as actions from "@/hooks/actions/sheet-actions";
import { useStore } from "@/hooks/store";
import type { WorkbookSession } from "@/hooks/workbook-session";
import { IconButton, MenuItem, MenuSeparator, Popover } from "@/ui";
import { Colors } from "./Colors";
import { CommandItem, useCommand, useController } from "./context";
import { useReorder, type Reorder } from "./reorder";

/** Where a tab dropped at a place of the visible ones goes in the whole list: hidden sheets keep theirs. */
export function sheetIndex(sheets: readonly SheetMeta[], to: number): number {
  return sheets.indexOf(sheets.filter(({ hidden }) => !hidden)[to]);
}

export function SheetTabs({ session }: { session: WorkbookSession }) {
  const controller = useController();
  const { sheets, activeSheet } = useStore(session.meta).info;
  const renaming = useStore(controller.renamingSheet);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [colors, setColors] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const visible = sheets.filter((sheet) => !sheet.hidden);
  const reorder = useReorder((id, to) => void actions.moveSheet(controller, Number(id), sheetIndex(sheets, to)));
  const add = useCommand("sheet.new");
  useEffect(() => {
    row.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeSheet, sheets.length]);
  return (
    <div className="sheets">
      <div className="sheet-row" role="tablist" aria-label={t("shell.sheets")} ref={row}
        onWheel={(event) => { event.currentTarget.scrollLeft += event.deltaY || event.deltaX; }}
        onKeyDown={(event) => {
          const step = ({ ArrowRight: 1, ArrowLeft: -1 } as const)[event.key as "ArrowRight" | "ArrowLeft"];
          if (event.target instanceof HTMLInputElement) return;
          if (event.key === "F2") controller.renamingSheet.set(activeSheet);
          else if (step) {
            event.preventDefault();
            const at = visible.findIndex((sheet) => sheet.id === activeSheet);
            void actions.activateSheet(controller, visible[(at + step + visible.length) % visible.length].id)
              .then(() => requestAnimationFrame(() => row.current?.querySelector<HTMLElement>("[aria-selected=true]")?.focus()));
          } else return;
          event.stopPropagation();
        }}>
        {visible.map((sheet) => (
          <SheetTab key={sheet.id} sheet={sheet} selected={sheet.id === activeSheet} renaming={sheet.id === renaming} reorder={reorder}
            onMenu={(x, y) => { setColors(false); setMenu({ x, y }); }} />
        ))}
      </div>
      <IconButton icon="plus" label={t("shell.newSheet")} shortcut={add.shortcut} className="new-sheet" onClick={() => void controller.runCommand("sheet.new")} />
      <Popover open={menu !== null} onClose={() => setMenu(null)} anchor={menu ?? { x: 0, y: 0 }} role="menu" label={t("shell.sheetMenu")} className={colors ? "color-menu" : ""}>
        {colors ? (
          <>
            <MenuItem keepOpen onSelect={() => setColors(false)}>{t("shell.back")}</MenuItem>
            <MenuSeparator />
            <Colors value={sheets.find((sheet) => sheet.id === activeSheet)?.color ?? null} none={t("shell.noColor")} onPick={(color) => {
              setMenu(null);
              void actions.setSheetColor(controller, session.activeSheet, color);
            }} />
          </>
        ) : (
          <>
            <CommandItem id="sheet.new" /><CommandItem id="sheet.rename">{t("shell.rename")}</CommandItem><CommandItem id="sheet.duplicate">{t("shell.duplicate")}</CommandItem>
            <MenuItem keepOpen onSelect={() => setColors(true)}>{t("shell.tabColor")}</MenuItem>
            <MenuSeparator />
            <CommandItem id="sheet.hide">{t("shell.hide")}</CommandItem><CommandItem id="sheet.unhide">{t("shell.unhideMore")}</CommandItem>
            <MenuSeparator />
            <CommandItem id="sheet.delete">{t("shell.delete")}</CommandItem>
          </>
        )}
      </Popover>
    </div>
  );
}

function SheetTab({ sheet, selected, renaming, reorder, onMenu }: { sheet: SheetMeta; selected: boolean; renaming: boolean; reorder: Reorder; onMenu(x: number, y: number): void }) {
  const controller = useController();
  const { onPointerDown, ...rest } = reorder;
  return (
    <div
      role="tab" className="sheet" aria-selected={selected} tabIndex={selected ? 0 : -1} data-sheet-id={sheet.id} data-tip={sheet.name.length > 20 ? sheet.name : undefined}
      onPointerDown={(event) => { if (!renaming) onPointerDown(event, String(sheet.id)); }} {...rest}
      onMouseDown={(event) => {
        if (renaming) return;
        event.preventDefault();
        if (event.button === 0) void actions.activateSheet(controller, sheet.id);
      }}
      onDoubleClick={() => controller.renamingSheet.set(sheet.id)}
      onContextMenu={(event) => {
        event.preventDefault();
        void actions.activateSheet(controller, sheet.id);
        onMenu(event.clientX, event.clientY);
      }}
    >
      {renaming ? <Rename name={sheet.name} onDone={(name) => {
        controller.renamingSheet.set(null);
        if (name !== null) void actions.renameSheet(controller, sheet.id, name);
        controller.focusGrid();
      }} /> : <span>{sheet.name}</span>}
      {sheet.color && <i className="sheet-color" style={{ background: sheet.color }} />}
    </div>
  );
}

function Rename({ name, onDone }: { name: string; onDone(name: string | null): void }) {
  const [text, setText] = useState(name);
  const done = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  // At once, so that nothing typed goes to the cells, and again if a closing menu gave the focus back to them.
  useLayoutEffect(() => {
    const focus = () => {
      if (document.activeElement === input.current) return;
      input.current?.focus();
      input.current?.select();
    };
    focus();
    const frame = requestAnimationFrame(focus);
    return () => cancelAnimationFrame(frame);
  }, []);
  const finish = (next: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(next);
  };
  return (
    <span className="sheet-rename" data-text={text}>
      <input ref={input} aria-label={t("shell.sheetName")} value={text} maxLength={31} spellCheck={false} onChange={(event) => setText(event.target.value)}
        onBlur={() => finish(text)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") finish(text);
          else if (event.key === "Escape") finish(null);
        }} />
    </span>
  );
}
