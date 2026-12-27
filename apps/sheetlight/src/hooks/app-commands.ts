import { t } from "@/app/i18n";
import type { BorderPreset } from "@/engine/contract";
import { filterOf, filtersOf } from "@/lib/filters";
import type { Command, CommandContext } from "@/model/commands";
import { NUMBER_FORMAT_PRESETS, THOUSANDS_STYLE } from "@/lib/number-formats";
import type { AppController } from "@/hooks/app-controller";
import { printing } from "@/print/state";
import type { CommandText } from "@/locales/commands";
import * as data from "@/hooks/actions/data-actions";
import * as fmt from "@/hooks/actions/format-actions";
import * as sheets from "@/hooks/actions/sheet-actions";
import * as view from "@/hooks/actions/view-actions";

/**
 * Every shell action as a `Command` with a stable id and its Excel shortcut.
 * Toolbar buttons, menus, context menus and the keyboard all go through
 * these. Ids are a public contract for other modules. Charts (WS6) plug in
 * through `controller.charts` (see chart-integration.ts): `insert.chart` is
 * enabled once an insert handler is set.
 */

type Run = (context: CommandContext) => void | Promise<void>;

interface Def {
  readonly id: CommandText;
  readonly group: string;
  readonly shortcut?: string;
  readonly enabled?: () => boolean;
  readonly active?: () => boolean;
  readonly run: Run;
}

export const BORDER_PRESETS: ReadonlyArray<{ preset: BorderPreset; shortcut?: string }> = [
  { preset: "bottom" },
  { preset: "top" },
  { preset: "left" },
  { preset: "right" },
  { preset: "none", shortcut: "Mod+Shift+_" },
  { preset: "all" },
  { preset: "outer", shortcut: "Mod+Shift+&" },
  { preset: "thickOuter" },
  { preset: "doubleBottom" },
  { preset: "inner" },
  { preset: "innerHorizontal" },
  { preset: "innerVertical" },
];

const NUMBER_SHORTCUTS: Record<string, string> = {
  general: "Mod+Shift+~",
  number: "Mod+Shift+!",
  currency: "Mod+Shift+$",
  shortDate: "Mod+Shift+#",
  time: "Mod+Shift+@",
  scientific: "Mod+Shift+^",
};

export function shellCommandDefs(c: AppController): Def[] {
  const has = () => c.session !== null;
  const style = () => c.activeCell.get()?.format.style ?? {};
  const info = () => c.session?.info;
  const run = (fn: () => unknown): Run => async () => {
    await fn();
  };

  const defs: Def[] = [
    // ----- File
    { id: "file.new", group: "file", shortcut: "Mod+N", run: run(() => c.manager.newWorkbook()) },
    { id: "file.open", group: "file", shortcut: "Mod+O", run: run(() => c.manager.open()) },
    {
      id: "file.save",
      group: "file",
      shortcut: "Mod+S",
      enabled: has,
      run: run(() => c.session && c.manager.save(c.session)),
    },
    {
      id: "file.saveAs",
      group: "file",
      shortcut: "Mod+Shift+S",
      enabled: has,
      run: run(() => c.session && c.manager.saveAs(c.session)),
    },
    { id: "file.print", group: "file", shortcut: "Mod+P", enabled: has, run: run(async () => { if (await c.session?.settle()) printing.set(true); }) },
    {
      id: "file.close",
      group: "file",
      shortcut: "Mod+W",
      enabled: has,
      run: run(() => c.session && c.manager.requestClose(c.session.id)),
    },
    {
      id: "file.csvOptions",
      group: "file",
      enabled: () => {
        const source = c.session?.source;
        return Boolean(source && source.kind !== "new" && info()?.csv);
      },
      run: run(() => c.session && c.openDialog({ kind: "csvOptions", sessionId: c.session.id })),
    },
    { id: "app.options", group: "file", run: run(() => c.openDialog({ kind: "options" })) },
    { id: "app.about", group: "file", run: run(() => c.openDialog({ kind: "about" })) },
    {
      id: "view.toggleTheme",
      group: "view",
      run: run(() => {
        const dark = document.documentElement.dataset.theme === "dark";
        c.settings.update({ theme: dark ? "light" : "dark" });
      }),
    },

    { id: "view.palette", group: "view", shortcut: "Mod+K", run: run(() => c.palette.set(true)) },

    // ----- Workbooks and sheets
    { id: "workbook.next", group: "window", shortcut: "Mod+Tab", run: run(() => c.manager.cycle(1)) },
    { id: "workbook.previous", group: "window", shortcut: "Mod+Shift+Tab", run: run(() => c.manager.cycle(-1)) },
    { id: "sheet.new", group: "sheets", shortcut: "Shift+F11", enabled: has, run: run(() => sheets.addSheet(c)) },
    { id: "sheet.next", group: "sheets", shortcut: "Mod+PageDown", enabled: has, run: run(() => sheets.cycleSheet(c, 1)) },
    { id: "sheet.previous", group: "sheets", shortcut: "Mod+PageUp", enabled: has, run: run(() => sheets.cycleSheet(c, -1)) },
    {
      id: "sheet.rename",
      group: "sheets",
      enabled: has,
      run: run(() => c.session && c.renamingSheet.set(c.session.activeSheet)),
    },
    {
      id: "sheet.delete",
      group: "sheets",
      enabled: has,
      run: run(() => c.session && sheets.requestDeleteSheet(c, c.session.activeSheet)),
    },
    {
      id: "sheet.duplicate",
      group: "sheets",
      enabled: has,
      run: run(() => c.session && sheets.duplicateSheet(c, c.session.activeSheet)),
    },
    {
      id: "sheet.hide",
      group: "sheets",
      enabled: has,
      run: run(() => c.session && sheets.setSheetHidden(c, c.session.activeSheet, true)),
    },
    {
      id: "sheet.unhide",
      group: "sheets",
      enabled: () => Boolean(info()?.sheets.some((s) => s.hidden)),
      run: run(() => c.openDialog({ kind: "unhideSheets" })),
    },

    // ----- Edit
    {
      id: "edit.undo",
      group: "edit",
      shortcut: "Mod+Z",
      enabled: () => Boolean(info()?.canUndo),
      run: run(() => c.session && c.manager.undo(c.session)),
    },
    {
      id: "edit.redo",
      group: "edit",
      shortcut: "Mod+Y",
      enabled: () => Boolean(info()?.canRedo),
      run: run(() => c.session && c.manager.redo(c.session)),
    },
    { id: "edit.cut", group: "clipboard", shortcut: "Mod+X", enabled: has, run: run(() => c.copy(true)) },
    { id: "edit.copy", group: "clipboard", shortcut: "Mod+C", enabled: has, run: run(() => c.copy(false)) },
    { id: "edit.paste", group: "clipboard", shortcut: "Mod+V", enabled: has, run: run(() => c.paste("all")) },
    {
      id: "edit.pasteSpecial",
      group: "clipboard",
      shortcut: "Mod+Alt+V",
      enabled: has,
      run: run(() => c.openDialog({ kind: "pasteSpecial" })),
    },
    { id: "edit.pasteValues", group: "clipboard", shortcut: "Mod+Shift+V", enabled: has, run: run(() => c.paste("values")) },
    {
      id: "edit.formatPainter",
      group: "clipboard",
      enabled: has,
      active: () => c.painter.get() !== null,
      run: run(() => c.startFormatPainter(false)),
    },
    {
      id: "edit.formatPainterSticky",
      group: "clipboard",
      enabled: has,
      run: run(() => c.startFormatPainter(true)),
    },
    {
      id: "edit.cancel",
      group: "clipboard",
      shortcut: "Escape",
      enabled: () => c.clipboard.clip.get() !== null || c.painter.get() !== null,
      run: run(() => c.clearMarquee()),
    },
    { id: "edit.clearContents", group: "edit", shortcut: "Delete", enabled: has, run: run(() => fmt.clear(c, "contents")) },
    { id: "edit.clearFormats", group: "edit", enabled: has, run: run(() => fmt.clear(c, "formats")) },
    { id: "edit.clearAll", group: "edit", enabled: has, run: run(() => fmt.clear(c, "all")) },
    { id: "edit.find", group: "edit", shortcut: "Mod+F", enabled: has, run: run(() => c.openDialog({ kind: "find", tab: "find" })) },
    {
      id: "edit.replace",
      group: "edit",
      shortcut: "Mod+H",
      enabled: has,
      run: run(() => c.openDialog({ kind: "find", tab: "replace" })),
    },
    { id: "edit.goTo", group: "edit", shortcut: "Mod+G", enabled: has, run: run(() => c.openDialog({ kind: "goTo" })) },

    // ----- Font
    { id: "format.bold", group: "font", shortcut: "Mod+B", enabled: has, active: () => style().bold === true, run: run(() => fmt.toggleStyle(c, "bold")) },
    { id: "format.italic", group: "font", shortcut: "Mod+I", enabled: has, active: () => style().italic === true, run: run(() => fmt.toggleStyle(c, "italic")) },
    {
      id: "format.underline",
      group: "font",
      shortcut: "Mod+U",
      enabled: has,
      active: () => Boolean(style().underline),
      run: run(() => fmt.toggleUnderline(c, true)),
    },
    {
      id: "format.underlineDouble",
      group: "font",
      enabled: has,
      active: () => style().underline === "double",
      run: run(() => fmt.toggleUnderline(c, "double")),
    },
    { id: "format.strike", group: "font", shortcut: "Mod+5", enabled: has, active: () => style().strike === true, run: run(() => fmt.toggleStyle(c, "strike")) },
    { id: "format.fontGrow", group: "font", enabled: has, run: run(() => fmt.stepFontSize(c, 1)) },
    { id: "format.fontShrink", group: "font", enabled: has, run: run(() => fmt.stepFontSize(c, -1)) },
    { id: "format.fontColor", group: "font", enabled: has, run: run(() => fmt.setStyle(c, { color: c.lastFontColor.get() })) },
    { id: "format.fill", group: "font", enabled: has, run: run(() => fmt.setStyle(c, { fill: c.lastFill.get() })) },
    { id: "format.noFill", group: "font", enabled: has, run: run(() => fmt.setStyle(c, { fill: null })) },
    {
      id: "format.borders",
      group: "font",
      enabled: has,
      run: run(() => fmt.setBorders(c, c.lastBorder.get())),
    },
    { id: "format.cells", group: "format", shortcut: "Mod+1", enabled: has, run: run(() => c.openDialog({ kind: "formatCells", tab: "number" })) },
    {
      id: "format.cells.font",
      group: "format",
      shortcut: "Mod+Shift+F",
      enabled: has,
      run: run(() => c.openDialog({ kind: "formatCells", tab: "font" })),
    },
    { id: "format.cells.border", group: "format", enabled: has, run: run(() => c.openDialog({ kind: "formatCells", tab: "border" })) },

    { id: "format.conditional", group: "format", enabled: has, active: () => c.formatPanel.get(), run: ({ source }) => c.formatPanel.set(source !== "toolbar" || !c.formatPanel.get()) },

    // ----- Alignment
    { id: "format.alignLeft", group: "alignment", enabled: has, active: () => style().hAlign === "left", run: run(() => fmt.toggleHAlign(c, "left")) },
    { id: "format.alignCenter", group: "alignment", enabled: has, active: () => style().hAlign === "center", run: run(() => fmt.toggleHAlign(c, "center")) },
    { id: "format.alignRight", group: "alignment", enabled: has, active: () => style().hAlign === "right", run: run(() => fmt.toggleHAlign(c, "right")) },
    { id: "format.alignTop", group: "alignment", enabled: has, active: () => style().vAlign === "top", run: run(() => fmt.toggleVAlign(c, "top")) },
    { id: "format.alignMiddle", group: "alignment", enabled: has, active: () => style().vAlign === "middle", run: run(() => fmt.toggleVAlign(c, "middle")) },
    {
      id: "format.alignBottom",
      group: "alignment",
      enabled: has,
      active: () => c.activeCell.get() !== null && (style().vAlign ?? "bottom") === "bottom",
      run: run(() => fmt.toggleVAlign(c, "bottom")),
    },
    { id: "format.wrap", group: "alignment", enabled: has, active: () => style().wrap === true, run: run(() => fmt.toggleStyle(c, "wrap")) },
    { id: "format.mergeCenter", group: "alignment", enabled: has, active: () => fmt.activeIsMerged(c), run: run(() => fmt.toggleMergeCenter(c)) },
    { id: "format.mergeAcross", group: "alignment", enabled: has, run: run(() => fmt.merge(c, "mergeAcross")) },
    { id: "format.merge", group: "alignment", enabled: has, run: run(() => fmt.merge(c, "merge")) },
    { id: "format.unmerge", group: "alignment", enabled: has, run: run(() => fmt.unmerge(c)) },
    { id: "format.indentIncrease", group: "alignment", enabled: has, run: run(() => fmt.stepIndent(c, 1)) },
    { id: "format.indentDecrease", group: "alignment", enabled: has, run: run(() => fmt.stepIndent(c, -1)) },

    // ----- Number
    {
      id: "format.numFmt.percentInteger",
      group: "number",
      shortcut: "Mod+Shift+%",
      enabled: has,
      run: run(() => fmt.setNumFmt(c, "0%")),
    },
    { id: "format.numFmt.thousands", group: "number", enabled: has, run: run(() => fmt.setNumFmt(c, THOUSANDS_STYLE)) },
    { id: "format.decimals.increase", group: "number", enabled: has, run: run(() => fmt.stepDecimals(c, 1)) },
    { id: "format.decimals.decrease", group: "number", enabled: has, run: run(() => fmt.stepDecimals(c, -1)) },

    // ----- Cells
    { id: "insert.rows", group: "cells", enabled: has, run: run(() => data.insertRows(c)) },
    { id: "insert.cols", group: "cells", enabled: has, run: run(() => data.insertCols(c)) },
    { id: "insert.cells", group: "cells", enabled: has, run: run(() => c.openDialog({ kind: "insertCells" })) },
    { id: "insert.smart", group: "cells", shortcut: "Mod+Plus", enabled: has, run: run(() => data.insertOrDeleteSmart(c, true)) },
    { id: "delete.rows", group: "cells", enabled: has, run: run(() => data.deleteRows(c)) },
    { id: "delete.cols", group: "cells", enabled: has, run: run(() => data.deleteCols(c)) },
    { id: "delete.cells", group: "cells", enabled: has, run: run(() => c.openDialog({ kind: "deleteCells" })) },
    { id: "delete.smart", group: "cells", shortcut: "Mod+Minus", enabled: has, run: run(() => data.insertOrDeleteSmart(c, false)) },
    { id: "format.rowHeight", group: "cells", enabled: has, run: run(() => c.openDialog({ kind: "rowHeight" })) },
    { id: "format.colWidth", group: "cells", enabled: has, run: run(() => c.openDialog({ kind: "colWidth" })) },
    {
      id: "format.autofitCols",
      group: "cells",
      enabled: () => Boolean(c.session?.grid),
      run: run(() => data.autofitColumns(c)),
    },
    { id: "format.hideRows", group: "cells", shortcut: "Mod+9", enabled: has, run: run(() => data.setHidden(c, "row", true)) },
    { id: "format.unhideRows", group: "cells", shortcut: "Mod+Shift+(", enabled: has, run: run(() => data.setHidden(c, "row", false)) },
    { id: "format.hideCols", group: "cells", shortcut: "Mod+0", enabled: has, run: run(() => data.setHidden(c, "col", true)) },
    { id: "format.unhideCols", group: "cells", enabled: has, run: run(() => data.setHidden(c, "col", false)) },

    {
      id: "insert.chart",
      group: "insert",
      shortcut: "Alt+F1",
      enabled: () => has() && c.charts.insertHandler.get() !== null,
      run: run(() => c.insertChart()),
    },
    { id: "chart.edit", group: "chart", enabled: () => c.charts.selected.get() !== null, run: run(() => c.charts.selected.get()?.edit()) },
    { id: "chart.copyImage", group: "chart", enabled: () => c.charts.selected.get() !== null, run: run(() => c.charts.selected.get()?.copyImage()) },
    { id: "chart.delete", group: "chart", enabled: () => c.charts.selected.get() !== null, run: run(() => c.charts.selected.get()?.remove()) },

    // ----- Data
    { id: "edit.fillDown", group: "edit", shortcut: "Mod+D", enabled: has, run: run(() => data.fillFrom(c, "down")) },
    { id: "edit.fillRight", group: "edit", shortcut: "Mod+R", enabled: has, run: run(() => data.fillFrom(c, "right")) },
    { id: "edit.sum", group: "edit", shortcut: "Alt+=", enabled: has, run: run(() => data.autoSum(c)) },
    { id: "data.sortAsc", group: "data", enabled: has, run: run(() => data.sortQuick(c, true)) },
    { id: "data.sortDesc", group: "data", enabled: has, run: run(() => data.sortQuick(c, false)) },
    { id: "data.sortCustom", group: "data", enabled: has, run: run(() => c.openDialog({ kind: "sortCustom" })) },
    {
      id: "data.filter",
      group: "data",
      shortcut: "Mod+Shift+L",
      enabled: has,
      active: () => Boolean(filterOf(c.sheetInfo.get(), c.selection?.active)),
      run: run(() => data.toggleAutoFilter(c)),
    },
    {
      id: "data.clearFilters",
      group: "data",
      enabled: () => filtersOf(c.sheetInfo.get()).some((f) => f.filteredCols.length > 0),
      run: run(() => data.clearAllFilters(c)),
    },

    // ----- View
    {
      id: "view.freezePanes",
      group: "view",
      enabled: has,
      active: () => view.isFrozen(c.sheetInfo.get()),
      run: run(() => view.toggleFreezePanes(c)),
    },
    { id: "view.freezeTopRow", group: "view", enabled: has, run: run(() => view.freeze(c, 1, 0)) },
    { id: "view.freezeFirstCol", group: "view", enabled: has, run: run(() => view.freeze(c, 0, 1)) },
    { id: "view.unfreeze", group: "view", enabled: () => view.isFrozen(c.sheetInfo.get()), run: run(() => view.freeze(c, 0, 0)) },
    {
      id: "view.gridLines",
      group: "view",
      enabled: has,
      active: () => c.sheetInfo.get()?.showGridLines !== false,
      run: run(() => view.toggleGridLines(c)),
    },
    { id: "view.zoomIn", group: "view", enabled: has, run: run(() => view.stepZoom(c, 1)) },
    { id: "view.zoomOut", group: "view", enabled: has, run: run(() => view.stepZoom(c, -1)) },
    { id: "view.zoom100", group: "view", enabled: has, run: run(() => view.setZoom(c, 1)) },
  ];

  for (const preset of NUMBER_FORMAT_PRESETS) {
    defs.push({
      id: preset.command as CommandText,
      group: "number",
      shortcut: NUMBER_SHORTCUTS[preset.id],
      enabled: has,
      active: () => c.activeCell.get()?.format.numFmt === preset.code,
      run: run(() => fmt.setNumFmt(c, preset.code)),
    });
  }

  for (const border of BORDER_PRESETS) {
    defs.push({
      id: `format.borders.${border.preset}`,
      group: "borders",
      shortcut: border.shortcut,
      enabled: has,
      run: run(async () => {
        const last = c.lastBorder.get();
        const style = border.preset === "thickOuter" ? "thick" : border.preset === "doubleBottom" ? "double" : last.style;
        await fmt.setBorders(c, { preset: border.preset, style, color: last.color });
        // The split button repeats this preset with the chosen line style.
        c.lastBorder.set({ preset: border.preset, style: last.style, color: last.color });
      }),
    });
  }

  return defs;
}

function toCommand(def: Def): Command {
  return {
    id: def.id,
    get label() {
      return t(`cmd.${def.id}`);
    },
    group: def.group,
    shortcut: def.shortcut,
    isEnabled: def.enabled,
    isActive: def.active,
    run: def.run,
  };
}

/** Registers every shell command; returns the unregister function. */
export function registerShellCommands(c: AppController): () => void {
  return c.registry.register(...shellCommandDefs(c).map(toCommand));
}
