import { useRef, useState } from "react";
import { t } from "@/app/i18n";
import { useStore } from "@/hooks/store";
import { MenuItem, MenuSeparator, Popover } from "@/ui";
import { CommandItem, useController } from "./context";

/** Right button on the grid: cells, headers of rows or columns, and the corner. */
export function GridMenu() {
  const controller = useController();
  const menu = useStore(controller.contextMenu);
  // What it had stays while it fades out.
  const [region, setRegion] = useState(menu?.region ?? "cell");
  const [data, setData] = useState(false);
  const [seen, setSeen] = useState(menu);
  if (seen !== menu) {
    setSeen(menu);
    if (menu) {
      setRegion(menu.region);
      setData(false);
    }
  }
  const at = useRef({ x: 0, y: 0 });
  if (menu) at.current = menu;
  const cells = region === "cell" || region === "corner";
  return (
    <Popover open={menu !== null} onClose={() => {
      controller.contextMenu.set(null);
      controller.focusGrid(true);
    }} anchor={at.current} role="menu" autoFocus label={t("shell.contextMenu")}>
      {data ? (
        <>
          <MenuItem keepOpen onSelect={() => setData(false)}>{t("shell.back")}</MenuItem>
          <MenuSeparator />
          <CommandItem from="contextMenu" id="data.sortAsc" /><CommandItem from="contextMenu" id="data.sortDesc" /><CommandItem from="contextMenu" id="data.sortCustom" />
          <MenuSeparator />
          <CommandItem from="contextMenu" id="data.filter" /><CommandItem from="contextMenu" id="data.clearFilters" />
        </>
      ) : (
        <>
          <CommandItem from="contextMenu" id="edit.cut" /><CommandItem from="contextMenu" id="edit.copy" /><CommandItem from="contextMenu" id="edit.paste" />
          <CommandItem from="contextMenu" id="edit.pasteValues" /><CommandItem from="contextMenu" id="edit.pasteSpecial" />
          <MenuSeparator />
          <CommandItem from="contextMenu" id={region === "rowHeader" ? "insert.rows" : region === "colHeader" ? "insert.cols" : "insert.cells"}>{t(cells ? "shell.insertMore" : "shell.insert")}</CommandItem>
          <CommandItem from="contextMenu" id={region === "rowHeader" ? "delete.rows" : region === "colHeader" ? "delete.cols" : "delete.cells"}>{t(cells ? "shell.deleteMore" : "shell.delete")}</CommandItem>
          <CommandItem from="contextMenu" id="edit.clearContents" />
          <MenuSeparator />
          {cells && (
            <>
              <MenuItem keepOpen onSelect={() => setData(true)}>{t("shell.sortFilter")}</MenuItem>
              <CommandItem from="contextMenu" id="insert.chart" />
              <MenuSeparator />
            </>
          )}
          <CommandItem from="contextMenu" id="format.cells" />
          {region === "rowHeader" && (
            <>
              <CommandItem from="contextMenu" id="format.rowHeight" />
              <CommandItem from="contextMenu" id="format.hideRows">{t("shell.hide")}</CommandItem><CommandItem from="contextMenu" id="format.unhideRows">{t("shell.unhide")}</CommandItem>
            </>
          )}
          {region === "colHeader" && (
            <>
              <CommandItem from="contextMenu" id="format.colWidth" /><CommandItem from="contextMenu" id="format.autofitCols" />
              <CommandItem from="contextMenu" id="format.hideCols">{t("shell.hide")}</CommandItem><CommandItem from="contextMenu" id="format.unhideCols">{t("shell.unhide")}</CommandItem>
            </>
          )}
        </>
      )}
    </Popover>
  );
}
