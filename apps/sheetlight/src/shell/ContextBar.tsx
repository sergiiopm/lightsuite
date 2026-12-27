import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { PickerButton } from "@doclight/shell/PickerButton";
import { Toolbar, useFit, useFitted, type ToolGroup } from "@doclight/shell/Toolbar";
import { t, translate, useLanguage } from "@/app/i18n";
import { fold } from "@/app/text";
import { CHART_VARIANTS } from "@/charts/variants";
import type { BorderStyle } from "@/engine/contract";
import { rangeContains } from "@/engine/types";
import * as fmt from "@/hooks/actions/format-actions";
import { BORDER_PRESETS } from "@/hooks/app-commands";
import { useStore } from "@/hooks/store";
import { useSettings } from "@/hooks/use-settings";
import { filtersOf } from "@/lib/filters";
import { NUMBER_FORMAT_PRESETS } from "@/lib/number-formats";
import type { CommandText } from "@/locales/commands";
import { Icon, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, NumberField, fromKeyboard, type MenuProps } from "@/ui";
import type { IconName } from "@/ui/icons";
import { Colors } from "./Colors";
import { CommandItem, Tool, useCommand, useController } from "./context";
import { familiesWith } from "./fonts";

/** A tool that repeats the last choice, and the arrow that opens the others. */
function Split({ id, tip, face, label, menuClass, children }: {
  id: CommandText; tip?: string; face: ReactNode; label: string; menuClass?: string; children: MenuProps["children"];
}) {
  const { enabled } = useCommand(id);
  return (
    <span className="split">
      <Tool id={id} label={tip}>{face}</Tool>
      <Menu label={label} className={menuClass} trigger={(props) => <IconButton label={label} disabled={!enabled} caret className="split-more" {...props} />}>{children}</Menu>
    </span>
  );
}

function NumberFormat() {
  const controller = useController();
  const code = useStore(controller.activeCell)?.format.numFmt ?? "General";
  const preset = NUMBER_FORMAT_PRESETS.find((item) => item.code === code);
  const label = t("shell.numberFormat");
  return (
    <Menu label={label} trigger={(props) => (
      <PickerButton label={label} text={preset ? translate(`cmd.${preset.command}`) : t("shell.custom")} className="pick-number" disabled={!controller.session} {...props} />
    )}>
      {NUMBER_FORMAT_PRESETS.map((item) => <CommandItem key={item.id} id={item.command as CommandText} />)}
      <MenuSeparator />
      <CommandItem id="format.cells">{t("shell.moreNumber")}</CommandItem>
    </Menu>
  );
}

function FontPicker() {
  const controller = useController();
  const cell = useStore(controller.activeCell);
  const family = cell?.format.style.fontFamily ?? controller.settings.get().defaultFont.family;
  const label = t("shell.font");
  return (
    <Menu role="listbox" autoFocus label={label} className="font-menu" trigger={(props) => (
      <PickerButton label={label} text={family} className="pick-font" disabled={!controller.session} {...props} />
    )}>
      {(close) => <Fonts value={family} onPick={(font) => {
        controller.session?.grid?.focus();
        close();
        void fmt.setStyle(controller, { fontFamily: font });
      }} />}
    </Menu>
  );
}
/** For the menu, which looks for the attribute: React focuses and does not write it. */
const focusFirst = (input: HTMLInputElement | null) => input?.setAttribute("data-autofocus", "");

function Fonts({ value, onPick }: { value: string; onPick(font: string): void }) {
  const [query, setQuery] = useState("");
  const wanted = fold(query.trim());
  const fonts = familiesWith(value).filter((font) => fold(font).includes(wanted));
  return (
    <>
      <input ref={focusFirst} className="ui-input menu-search" placeholder={t("shell.fontSearch")} aria-label={t("shell.fontSearch")} value={query} spellCheck={false}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          // One that is not in the list can be asked for too.
          if (event.key !== "Enter" || !query.trim()) return;
          event.preventDefault();
          onPick(fonts[0] ?? query.trim());
        }} />
      <div className="menu-scroll">
        {fonts.map((font) => <MenuItem key={font} checked={font === value} style={{ fontFamily: `"${font}", var(--ui)` }} onSelect={() => onPick(font)}>{font}</MenuItem>)}
        {fonts.length === 0 && <MenuLabel>{t("common.noResults")}</MenuLabel>}
      </div>
    </>
  );
}

function FontSize() {
  const controller = useController();
  const cell = useStore(controller.activeCell);
  const [round, setRound] = useState(0);
  const size = cell?.format.style.fontSize ?? controller.settings.get().defaultFont.size;
  return (
    <div className="size" data-tip={t("shell.fontSize")} onKeyDown={(event) => {
      if (event.key === "Escape") setRound(round + 1);
      if (event.key === "Enter" || event.key === "Escape") controller.focusGrid(true);
    }}>
      <Tool id="format.fontShrink" />
      <NumberField key={round} plain aria-label={t("shell.fontSize")} value={size} min={1} max={409} step={1} precision={1} disabled={!controller.session}
        onChange={(value) => void fmt.setStyle(controller, { fontSize: Math.round(value * 2) / 2 })} />
      <Tool id="format.fontGrow" />
    </div>
  );
}

function FillColor() {
  const controller = useController();
  const color = useStore(controller.lastFill);
  return (
    <Split id="format.fill" label={t("shell.fillColors")} menuClass="color-menu" face={<span className="under"><Icon name="bucket" /><i style={{ background: color }} /></span>}>
      {(close) => <Colors value={controller.activeCell.get()?.format.style.fill ?? null} none={t("shell.noFill")} onPick={(picked) => {
        close();
        if (picked) controller.lastFill.set(picked);
        void fmt.setStyle(controller, { fill: picked });
      }} />}
    </Split>
  );
}
function TextColor() {
  const controller = useController();
  const color = useStore(controller.lastFontColor);
  return (
    <Split id="format.fontColor" label={t("shell.fontColors")} menuClass="color-menu" face={<span className="color-letter">A<i style={{ background: color }} /></span>}>
      {(close) => <Colors value={controller.activeCell.get()?.format.style.color ?? null} none={t("shell.automatic")} onPick={(picked) => {
        close();
        if (picked) controller.lastFontColor.set(picked);
        void fmt.setStyle(controller, { color: picked });
      }} />}
    </Split>
  );
}

const LINES: BorderStyle[] = ["thin", "medium", "thick", "dashed", "dotted", "double", "hair"];

function Borders() {
  const controller = useController();
  const last = useStore(controller.lastBorder);
  return (
    <Split id="format.borders" label={t("shell.borderMenu")} menuClass="borders-menu" face={<Icon name="borders" />} tip={translate(`cmd.format.borders.${last.preset}`)}>
      {() => <BorderMenu />}
    </Split>
  );
}
function BorderMenu() {
  const controller = useController();
  const last = useStore(controller.lastBorder);
  const [page, setPage] = useState<"lines" | "color" | null>(null);
  if (page) {
    return (
      <>
        <MenuItem keepOpen className="stays" onSelect={() => setPage(null)}>{t("shell.back")}</MenuItem>
        <MenuSeparator />
        {page === "color" ? (
          <Colors value={last.color} onPick={(color) => {
            controller.lastBorder.set({ ...last, color: color ?? "#000000" });
            setPage(null);
          }} />
        ) : LINES.map((style) => (
          <MenuItem key={style} keepOpen className="stays" checked={style === last.style} onSelect={() => {
            controller.lastBorder.set({ ...last, style });
            setPage(null);
          }}>{t(`dlg.${style as "thin"}`)}</MenuItem>
        ))}
      </>
    );
  }
  return (
    <>
      {BORDER_PRESETS.map(({ preset }) => <CommandItem key={preset} id={`format.borders.${preset}`} />)}
      <MenuSeparator />
      <MenuItem keepOpen className="stays" onSelect={() => setPage("lines")}><span className="line-now">{t("shell.lineStyle")}<small>{t(`dlg.${last.style as "thin"}`)}</small></span></MenuItem>
      <MenuItem keepOpen className="stays" onSelect={() => setPage("color")}><span className="line-now">{t("shell.lineColor")}<i style={{ background: last.color }} /></span></MenuItem>
      <CommandItem id="format.cells.border" />
    </>
  );
}

function Align() {
  const controller = useController();
  const align = useStore(controller.activeCell)?.format.style.hAlign;
  const icon: IconName = align === "center" || align === "right" ? align : "left";
  const label = t("shell.align");
  return (
    <Menu label={label} trigger={(props) => <IconButton icon={icon} label={label} disabled={!controller.session} caret {...props} />}>
      <CommandItem id="format.alignLeft" icon /><CommandItem id="format.alignCenter" icon /><CommandItem id="format.alignRight" icon />
      <MenuSeparator />
      <CommandItem id="format.alignTop" icon /><CommandItem id="format.alignMiddle" icon /><CommandItem id="format.alignBottom" icon />
      <MenuSeparator />
      <CommandItem id="format.indentIncrease" icon /><CommandItem id="format.indentDecrease" icon />
    </Menu>
  );
}

/** A button that opens a list of commands. */
function CommandMenu({ label, icon, text, children }: { label: string; icon: IconName; text?: string; children: ReactNode }) {
  const controller = useController();
  return (
    <Menu label={label} trigger={(props) => <IconButton icon={icon} label={label} text={text} disabled={!controller.session} caret {...props} />}>{children}</Menu>
  );
}

function MoreText() {
  const controller = useController();
  const label = t("shell.moreText");
  return (
    <Menu label={label} trigger={(props) => <IconButton label={label} disabled={!controller.session} caret {...props}><span className="glyph glyph-more">Aa</span></IconButton>}>
      <CommandItem id="format.strike" /><CommandItem id="format.underlineDouble" />
      <MenuSeparator />
      <CommandItem id="edit.clearContents" /><CommandItem id="edit.clearFormats" /><CommandItem id="edit.clearAll" />
      <MenuSeparator />
      <CommandItem id="format.cells.font" /><CommandItem id="format.cells" />
    </Menu>
  );
}

/** One click copies the format once; two, until Escape. */
function Painter() {
  const controller = useController();
  return (
    <span onDoubleClick={() => {
      controller.stopFormatPainter();
      controller.startFormatPainter(true);
    }}><Tool id="edit.formatPainter" /></span>
  );
}

function cellGroups(say: (text: string) => string | undefined, table: boolean): ToolGroup[] {
  const groups: ToolGroup[] = [
    {
      id: "number", priority: 7, gap: true, content: <NumberFormat />,
    },
    {
      id: "digits", priority: 4, content: (
        <>
          <Tool id="format.numFmt.percentInteger"><span className="glyph glyph-text">%</span></Tool>
          <Tool id="format.numFmt.thousands"><span className="glyph glyph-text glyph-wide">000</span></Tool>
          <Tool id="format.decimals.decrease" /><Tool id="format.decimals.increase" />
        </>
      ),
    },
    { id: "font", priority: 6, gap: true, content: <><FontPicker /><FontSize /></> },
    {
      id: "letters", priority: 9, gap: true, content: (
        <>
          <Tool id="format.bold"><span className="glyph">{t("shell.bold")}</span></Tool>
          <Tool id="format.italic"><span className="glyph glyph-italic">{t("shell.italic")}</span></Tool>
          <Tool id="format.underline"><span className="glyph glyph-underline">{t("shell.underline")}</span></Tool>
        </>
      ),
    },
    { id: "more-text", priority: 3, content: <MoreText /> },
    { id: "colors", priority: 8, gap: true, content: <><FillColor /><TextColor /><Borders /></> },
    { id: "conditional", priority: 4, content: <Tool id="format.conditional" /> },
    { id: "align", priority: 5, gap: true, content: <Align /> },
    {
      id: "wrap", priority: 4, content: (
        <>
          <Tool id="format.wrap" />
          <Split id="format.mergeCenter" label={t("shell.merge")} face={<Icon name="merge" />}>
            <CommandItem id="format.mergeCenter" /><CommandItem id="format.mergeAcross" /><CommandItem id="format.merge" /><CommandItem id="format.unmerge" />
          </Split>
        </>
      ),
    },
    { id: "painter", priority: 2, content: <Painter /> },
    {
      id: "insert", priority: 6, gap: true, content: (
        <CommandMenu label={t("shell.insertDelete")} icon="plus" text={say(t("shell.insert"))}>
          <CommandItem id="insert.rows" /><CommandItem id="insert.cols" /><CommandItem id="insert.cells" />
          <CommandItem id="insert.chart" /><CommandItem id="sheet.new" />
          <MenuSeparator />
          <CommandItem id="delete.rows" /><CommandItem id="delete.cols" /><CommandItem id="delete.cells" />
        </CommandMenu>
      ),
    },
    {
      id: "view", priority: 4, content: (
        <CommandMenu label={t("shell.sheetView")} icon="freeze">
          <CommandItem id="view.freezePanes" /><CommandItem id="view.freezeTopRow" /><CommandItem id="view.freezeFirstCol" /><CommandItem id="view.unfreeze" />
          <MenuSeparator />
          <CommandItem id="view.gridLines" />
          <MenuSeparator />
          <CommandItem id="format.rowHeight" /><CommandItem id="format.colWidth" /><CommandItem id="format.autofitCols" />
          <MenuSeparator />
          <CommandItem id="format.hideRows" /><CommandItem id="format.unhideRows" /><CommandItem id="format.hideCols" /><CommandItem id="format.unhideCols" />
          <MenuSeparator />
          <CommandItem id="view.toggleTheme" />
        </CommandMenu>
      ),
    },
  ];
  // At the end, where the menu of sorting is, so that no tool moves when the cell enters or leaves a table.
  groups.push(...(table ? [where("shell.whereTable"), {
    id: "data", priority: 9, content: (
      <>
        <Tool id="data.sortAsc" /><Tool id="data.sortDesc" /><Tool id="data.sortCustom" />
        <Tool id="data.clearFilters" /><Tool id="data.filter" label={t("shell.removeFilter")} />
      </>
    ),
  }] : [{
    id: "data", priority: 5, content: (
      <CommandMenu label={t("shell.sortFilter")} icon="filter">
        <CommandItem id="data.sortAsc" icon /><CommandItem id="data.sortDesc" icon /><CommandItem id="data.sortCustom" icon />
        <MenuSeparator />
        <CommandItem id="data.filter" icon /><CommandItem id="data.clearFilters" icon />
      </CommandMenu>
    ),
  }]));
  return groups;
}

const where = (key: "shell.whereTable" | "shell.whereChart"): ToolGroup => ({ id: "where", priority: 1, gap: true, content: <span className="where">{t(key)}</span> });

function chartGroups(say: (text: string) => string | undefined): ToolGroup[] {
  return [
    where("shell.whereChart"),
    {
      id: "chart", priority: 9, content: (
        <>
          <Tool id="chart.edit" text={t("shell.editChart")} /><ChartType text={t("shell.changeType")} />
          <Tool id="chart.copyImage" text={say(t("shell.copyImage"))} /><Tool id="chart.delete" text={say(t("shell.delete"))} />
        </>
      ),
    },
  ];
}
function ChartType({ text }: { text: string }) {
  const chart = useStore(useController().charts.selected);
  return (
    <Menu label={text} trigger={(props) => <IconButton icon="chart" label={text} text={text} caret {...props} />}>
      {() => CHART_VARIANTS.map((variant) => <MenuItem key={variant.id} checked={variant.id === chart?.variant} onSelect={() => chart?.setVariant(variant.id)}>{variant.label}</MenuItem>)}
    </Menu>
  );
}

/** One stop with Tab, and the arrows inside, as a toolbar should. */
function moveWithArrows(event: KeyboardEvent<HTMLDivElement>) {
  const direction = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  const from = event.target as HTMLElement;
  if (!direction || from.closest("[popover]") || from instanceof HTMLInputElement) return;
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled),input")].filter((item) => !item.closest("[popover]"));
  const at = stops.indexOf(from);
  if (at < 0) return;
  event.preventDefault();
  stops[(at + direction + stops.length) % stops.length].focus();
}

/** The tools of what is selected: cells, a table or a chart. */
export function ContextBar() {
  useLanguage();
  useSettings();
  const controller = useController();
  useStore(controller.manager.state);
  const bar = useRef<HTMLDivElement>(null);
  const chart = useStore(controller.charts.selected) !== null;
  const info = useStore(controller.sheetInfo);
  const cell = useStore(controller.activeCell);
  const table = Boolean(cell && filtersOf(info).some((filter) => rangeContains(filter.range, cell.row, cell.col)));
  const search = useCommand("view.palette");
  // `text` is what the bar has most of the time: here, the tools of the cells.
  const { look, side, hidden, fit, isKnown } = useFit(bar, chart ? "chart" : table ? "table" : "text", "");
  const say = (text: string) => (look === "words" ? text : undefined);
  const groups = chart ? chartGroups(say) : cellGroups(say, table);
  useFitted(fit, groups);

  // The tools fade in only when the pointer brought them.
  const [shown, setShown] = useState({ chart, fade: false });
  if (shown.chart !== chart) setShown({ chart, fade: !fromKeyboard() });

  return (
    <div className="bar" ref={bar} role="toolbar" aria-label={t("shell.tools")} data-chart-ui="" onClick={(event) => {
      // Something was chosen in a menu: the cells have the keyboard again, as in Excel.
      const item = (event.target as Element).closest(".ui-item,.swatches button");
      if (item && !item.classList.contains("stays") && !chart) controller.session?.grid?.focus();
    }} onKeyDown={(event) => {
      if (event.key === "Escape") controller.focusGrid(true);
      else moveWithArrows(event);
    }}>
      <Tool id="edit.undo" /><Tool id="edit.redo" /><i className="gap" />
      <div className="tools-room" key={String(chart)} data-fade={shown.fade || undefined}>
        <Toolbar {...{ groups, hidden, isKnown, look }} context={chart ? "chart" : table ? "table" : "cells"} />
      </div>
      <IconButton icon="search" label={search.label} className="tool-search" text={side !== "icons" ? <kbd>{search.shortcut}</kbd> : undefined} onClick={() => controller.palette.set(true)} />
    </div>
  );
}
