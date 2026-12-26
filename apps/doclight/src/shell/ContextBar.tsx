import { useRef, useState, type KeyboardEvent } from "react";
import { t, useLanguage } from "@/app/i18n";
import { activeEditor, useActive } from "@/app/session";
import { styleName } from "@/app/style-names";
import {
  applyStyle, getContext, run, setCellBorders, setCells, setObject, setParagraph, setRun, type Command, type ShapeAttrs,
} from "@/editor/core";
import { IconButton, Menu, MenuItem, MenuSeparator, NumberField, fromKeyboard } from "@/ui";
import type { IconName } from "@/ui/icons";
import { ColorMenu } from "./ColorMenu";
import { execute } from "./context";
import { FontMenu } from "./FontMenu";
import { gallery, preview, useFormat, type Format } from "./format";
import { InsertMenu } from "./InsertMenu";
import { PickerButton } from "./PickerButton";
import { CommandItem, Tool, labelOf, shortcutOf } from "./Tool";
import { Toolbar, useFit, useFitted, type ToolGroup } from "./Toolbar";

type Kind = "text" | "list" | "table" | "image" | "shape" | "math" | "header" | "footer" | "footnote" | "endnote";

function apply(command: Command): void {
  adjust(command);
  activeEditor()?.view.focus();
}
/** From a number: the arrows go on changing it, and Enter goes back to the text. */
function adjust(command: Command): void {
  const editor = activeEditor();
  if (editor) run(editor, command);
}

function StyleMenu({ format }: { format: Format }) {
  const label = t("shell.style");
  return (
    <Menu label={label} className="style-menu" trigger={(props) => (
      <PickerButton label={label} text={format.styleLabel ?? t("shell.mixedStyle")} mixed={!format.styleLabel} className="pick-style" {...props} />
    )}>
      {() => {
        const editor = activeEditor()!;
        return (
          <>
            {gallery(editor).map((style) => (
              <MenuItem key={style.id} checked={style.id === format.style} style={preview(editor, style)} onSelect={() => apply(applyStyle(style.id))}>
                {styleName(style)}
              </MenuItem>
            ))}
            <MenuSeparator />
            <CommandItem id="format.styleNew" />
            <CommandItem id="format.styles" />
            <CommandItem id="format.clear" />
          </>
        );
      }}
    </Menu>
  );
}

const ALIGN_ICONS: Record<NonNullable<Format["align"]>, IconName> = { left: "left", center: "center", right: "right", justify: "just" };
const LINES = [1, 1.15, 1.5, 2, 2.5, 3];

function AlignMenu({ align, cells }: { align: Format["align"]; cells?: boolean }) {
  return (
    <Menu label={t("shell.align")} trigger={(props) => <IconButton icon={ALIGN_ICONS[align ?? "left"]} label={t("shell.align")} caret {...props} />}>
      <CommandItem id="paragraph.left" icon /><CommandItem id="paragraph.center" icon />
      <CommandItem id="paragraph.right" icon /><CommandItem id="paragraph.justify" icon />
      {cells && (
        <>
          <MenuSeparator />
          <CommandItem id="table.top" icon="valignTop" /><CommandItem id="table.middle" icon="valignMiddle" /><CommandItem id="table.bottom" icon="valignBottom" />
        </>
      )}
    </Menu>
  );
}

function SpacingMenu({ line, before, after }: Format) {
  const name = (value: number) => (value === 1 ? t("shell.single") : value === 2 ? t("shell.double") : value.toLocaleString());
  return (
    <Menu label={t("shell.spacing")} trigger={(props) => <IconButton icon="spacing" label={t("shell.spacing")} caret {...props} />}>
      {LINES.map((value) => (
        <MenuItem key={value} checked={line !== null && Math.abs(line - value) < 0.01} onSelect={() => apply(setParagraph({ line: { value: Math.round(value * 240), rule: "auto" } }))}>
          {name(value)}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem onSelect={() => apply(setParagraph({ spaceBefore: before ? 0 : 240 }))}>{t(before ? "shell.noSpaceBefore" : "shell.spaceBefore")}</MenuItem>
      <MenuItem onSelect={() => apply(setParagraph({ spaceAfter: after ? 0 : 160 }))}>{t(after ? "shell.noSpaceAfter" : "shell.spaceAfter")}</MenuItem>
      <MenuSeparator />
      <CommandItem id="paragraph.indent" /><CommandItem id="paragraph.outdent" />
      <CommandItem id="format.paragraph" />
    </Menu>
  );
}

function Letters() {
  return (
    <>
      <Tool id="format.bold"><span className="glyph">{t("shell.boldLetter")}</span></Tool>
      <Tool id="format.italic"><span className="glyph glyph-italic">{t("shell.italicLetter")}</span></Tool>
      <Tool id="format.underline"><span className="glyph glyph-underline">{t("shell.underlineLetter")}</span></Tool>
    </>
  );
}

function MoreFormat() {
  const label = t("shell.moreFormat");
  return (
    <Menu label={label} trigger={(props) => <IconButton label={label} caret {...props}><span className="glyph glyph-more">Aa</span></IconButton>}>
      <CommandItem id="format.strike" /><CommandItem id="format.superscript" /><CommandItem id="format.subscript" />
      <CommandItem id="format.smallCaps" /><CommandItem id="format.caps" /><CommandItem id="format.hidden" />
      <MenuSeparator />
      <CommandItem id="format.upper" /><CommandItem id="format.lower" /><CommandItem id="format.title" /><CommandItem id="format.sentence" />
      <MenuSeparator />
      <CommandItem id="format.copy" /><CommandItem id="format.paste" /><CommandItem id="format.clear" />
      <CommandItem id="format.font" />
    </Menu>
  );
}

function Size({ size }: { size: number | null }) {
  return (
    <div className="size" data-tip={t("shell.size")}>
      <Tool id="format.smaller" />
      <NumberField plain aria-label={t("shell.size")} value={size} min={1} max={1638} step={1} precision={1} onChange={(value) => adjust(setRun({ size: Math.round(value * 2) }))} />
      <Tool id="format.larger" />
    </div>
  );
}

const colorOf = (value: string | null) => (value && value !== "auto" ? `#${value}` : "var(--ink)");

function Highlight({ value }: { value: string | null }) {
  return (
    <ColorMenu label={t("shell.highlight")} icon="mark" palette="pastel" marks={["shading"]} value={value}
      onPick={(color) => apply(setRun({ highlight: null, shading: color }))} />
  );
}
function TextColor({ value }: { value: string | null }) {
  return (
    <ColorMenu label={t("shell.color")} palette="ink" marks={["color"]} value={value} onPick={(color) => apply(setRun({ color: color ?? "auto" }))}>
      <span className="color-letter">A<i style={{ background: colorOf(value) }} /></span>
    </ColorMenu>
  );
}

function groupsOf(kind: Kind, format: Format, labels: boolean, inherited: boolean): ToolGroup[] {
  const say = (text: string) => (labels ? text : undefined);
  const insert: ToolGroup = { id: "insert", priority: 9, gap: true, content: <InsertMenu text={say(t("shell.insert"))} /> };
  const letters: ToolGroup = { id: "letters", priority: 8, gap: true, content: <Letters /> };
  const done: ToolGroup = { id: "done", priority: 9, gap: true, content: <Tool id="story.close" text={t("shell.done")} className="tool-done" /> };
  // At the end, and counted in a text too, so the rest stays in its place when the cursor goes into a list.
  const levels: ToolGroup = {
    id: "levels", priority: 0, gap: true, absent: kind !== "list", content: (
      <>
        <Tool id="paragraph.outdent" icon="outdent" /><Tool id="paragraph.indent" icon="indent" />
        <Menu label={t("shell.listOptions")} trigger={(props) => <IconButton icon="dots" label={t("shell.listOptions")} {...props} />}>
          <CommandItem id="list.restart" /><CommandItem id="list.continue" /><CommandItem id="list.multilevel" />
          <CommandItem id="format.lists" />
          <MenuSeparator />
          <CommandItem id="list.remove" />
        </Menu>
      </>
    ),
  };
  const where = (key: Parameters<typeof t>[0]): ToolGroup => ({ id: "where", priority: 1, content: <span className="where">{t(key)}</span> });

  switch (kind) {
    case "table":
      return [
        where("shell.whereTable"),
        { id: "rows", priority: 8, content: <><Tool id="table.rowAbove" /><Tool id="table.rowBelow" /><Tool id="table.columnLeft" /><Tool id="table.columnRight" /></> },
        {
          id: "delete", priority: 7, content: (
            <Menu label={t("shell.deleteCells")} trigger={(props) => <IconButton icon="delCells" label={t("shell.deleteCells")} caret {...props} />}>
              <CommandItem id="table.deleteRow" /><CommandItem id="table.deleteColumn" /><CommandItem id="table.delete" />
            </Menu>
          ),
        },
        { id: "merge", priority: 6, gap: true, content: <><Tool id="table.merge" text={say(t("shell.merge"))} /><Tool id="table.split" /></> },
        {
          id: "borders", priority: 5, gap: true, content: (
            <>
              <BordersMenu />
              <ColorMenu label={t("shell.shading")} icon="shade" palette="pastel" marks={["shading"]} value={null} onPick={(color) => apply(setCells({ shading: color }))} />
            </>
          ),
        },
        { id: "head", priority: 3, content: <Tool id="table.header" text={say(t("shell.headerShort"))} /> },
        letters,
        { id: "colors", priority: 2, content: <TextColor value={format.color} /> },
        { id: "align", priority: 7, content: <AlignMenu align={format.align} cells /> },
        {
          id: "table-more", priority: 4, content: (
            <Menu label={t("shell.tableOptions")} trigger={(props) => <IconButton icon="table" label={t("shell.tableOptions")} caret {...props} />}>
              <CommandItem id="table.distribute" /><CommandItem id="table.banded" /><CommandItem id="table.properties" />
            </Menu>
          ),
        },
        { ...insert, gap: false },
      ];
    case "image":
      return [
        where("shell.whereImage"),
        { id: "wrap", priority: 8, content: <><Tool id="image.wrap.inline" /><Tool id="image.wrap.square" /><Tool id="image.wrap.topAndBottom" /><Tool id="image.wrap.behind" /></> },
        { id: "crop", priority: 6, gap: true, content: <Tool id="image.crop" icon="crop" text={say(t("shell.crop"))} /> },
        { id: "change", priority: 5, content: <Tool id="image.change" text={say(t("shell.change"))} /> },
        { id: "caption", priority: 4, content: <Tool id="insert.caption" icon="caption" text={say(t("shell.caption"))} label={t("shell.caption")} /> },
        { id: "alt", priority: 7, content: <Tool id="image.alt" icon="alt" text={say(t("shell.alt"))} /> },
        { id: "layout", priority: 3, content: <Tool id="image.layout" icon="dots" /> },
      ];
    case "shape":
      return [
        where("shell.whereShape"),
        { id: "wrap", priority: 8, content: <><Tool id="image.wrap.inline" /><Tool id="image.wrap.square" /><Tool id="image.wrap.topAndBottom" /><Tool id="image.wrap.behind" /><Tool id="image.wrap.front" /></> },
        { id: "fill", priority: 7, gap: true, content: <ShapeColors /> },
        { id: "layout", priority: 3, content: <><Tool id="shape.format" icon="shape" /><Tool id="image.layout" icon="dots" /></> },
        { id: "alt", priority: 6, content: <Tool id="image.alt" icon="alt" /> },
        { id: "remove", priority: 5, gap: true, content: <Tool id="object.delete" icon="x" /> },
      ];
    case "math":
      return [
        where("shell.whereMath"),
        { id: "edit", priority: 9, content: <Tool id="equation.edit" icon="eq" text={t("shell.editEquation")} /> },
        { id: "remove", priority: 5, content: <Tool id="object.delete" icon="x" /> },
      ];
    case "header":
    case "footer":
      // The names of its options go before what gives format to the text.
      return [
        where(kind === "header" ? "shell.whereHeader" : "shell.whereFooter"),
        { ...letters, gap: false },
        { id: "font", priority: 7, content: <><FontMenu value={format.font} onPick={(font) => apply(setRun({ font }))} /><Size size={format.size} /></> },
        { id: "colors", priority: 6, content: <TextColor value={format.color} /> },
        { id: "align", priority: 5, content: <AlignMenu align={format.align} /> },
        { id: "number", priority: 8, gap: true, content: (
          <Menu label={t("shell.numbering")} trigger={(props) => <IconButton icon="hf" label={t("shell.numbering")} text={say(t("shell.numbering"))} caret {...props} />}>
            <CommandItem id="insert.pageNumber" /><CommandItem id="story.pageCount" /><CommandItem id="insert.date" />
          </Menu>
        ) },
        { id: "first", priority: 4, content: <Tool id="story.first" text={t("shell.firstPage")} /> },
        { id: "even", priority: 3, content: <Tool id="story.even" text={t("shell.evenPages")} /> },
        ...(inherited ? [{ id: "unlink", priority: 2, content: <Tool id="story.unlink" text={t("shell.unlink")} /> }] : []),
        done,
      ];
    case "footnote":
    case "endnote":
      return [
        where(kind === "footnote" ? "shell.whereFootnote" : "shell.whereEndnote"),
        { ...letters, gap: false },
        { id: "font", priority: 3, content: <><FontMenu value={format.font} onPick={(font) => apply(setRun({ font }))} /><Size size={format.size} /></> },
        { id: "colors", priority: 4, content: <><TextColor value={format.color} /><Highlight value={format.highlight} /></> },
        done,
      ];
    default:
      return [
        { id: "style", priority: 9, content: <StyleMenu format={format} /> },
        { id: "font", priority: 4, content: <FontMenu value={format.font} onPick={(font) => apply(setRun({ font }))} /> },
        { id: "size", priority: 7, content: <Size size={format.size} /> },
        letters,
        { id: "colors", priority: 6, content: <><TextColor value={format.color} /><Highlight value={format.highlight} /></> },
        { id: "more", priority: 2, content: <MoreFormat /> },
        { id: "align", priority: 5, gap: true, content: <AlignMenu align={format.align} /> },
        { id: "lists", priority: 5, content: <><Tool id="list.bullets" /><Tool id="list.numbers" /></> },
        { id: "spacing", priority: 3, content: <SpacingMenu {...format} /> },
        insert,
        levels,
      ];
  }
}

function BordersMenu() {
  const border = { style: "single", size: 4, space: 0, color: "auto" };
  const items = [["all", "shell.allBorders"], ["outside", "shell.outside"], ["inside", "shell.inside"], ["top", "shell.topBorder"], ["bottom", "shell.bottomBorder"], ["none", "shell.noBorders"]] as const;
  return (
    <Menu label={t("shell.borders")} trigger={(props) => <IconButton icon="borders" label={t("shell.borders")} caret {...props} />}>
      {items.map(([target, label]) => (
        <MenuItem key={target} onSelect={() => apply(setCellBorders(target, target === "none" ? null : border))}>{t(label)}</MenuItem>
      ))}
      <CommandItem id="format.borders" />
    </Menu>
  );
}

function ShapeColors() {
  const { fill, stroke } = useActive((_document, editor) => {
    const node = getContext(editor.state).object?.node;
    const attrs = node?.type.name === "shape" ? (node.attrs as ShapeAttrs) : null;
    return { fill: attrs?.fill ?? null, stroke: attrs?.stroke ?? null };
  }, { fill: null, stroke: null });
  return (
    <>
      <ColorMenu label={t("shell.fill")} palette="pastel" marks={["shading"]} value={fill} icon="shade" onPick={(color) => apply(setObject({ fill: color }))} />
      <ColorMenu label={t("shell.outlineColor")} palette="ink" marks={["color"]} value={stroke?.color ?? null} icon="borders"
        onPick={(color) => apply(setObject({ stroke: color ? { width: 9525, ...stroke, color } : { width: 9525, ...stroke, color: "000000" } }))} />
    </>
  );
}

/** The tools for what is selected, and at the right what is always at hand. */
export function ContextBar() {
  useLanguage();
  const bar = useRef<HTMLDivElement>(null);
  const kind = useActive<Kind>((document, editor) => {
    const context = getContext(editor.state).kind;
    return document.story && (context === "text" || context === "list") ? document.story.kind : context;
  }, "text");
  const format = useFormat();
  // The tools fade in only when the pointer brought them.
  const shape = kind === "list" ? "text" : kind;
  const inherited = useActive((document) => document.story?.request?.inherited ?? false, false);
  const narrow = (bar.current?.clientWidth ?? innerWidth) < 870;
  const { look, side, hidden, fit, isKnown } = useFit(bar, shape, narrow ? "narrow" : "wide");
  const groups = groupsOf(kind, format, look === "words", inherited);
  if (narrow) groups.push({ id: "history", priority: 1, gap: true, content: <><Tool id="edit.undo" /><Tool id="edit.redo" /></> });
  useFitted(fit, groups);
  const [shown, setShown] = useState({ shape, fade: false });
  if (shown.shape !== shape) setShown({ shape, fade: !fromKeyboard() });

  return (
    <div className="bar" ref={bar} role="toolbar" aria-label={t("shell.tools")} onKeyDown={moveWithArrows}>
      <Tool id="view.outline" label={t("shell.outline")} />
      {!narrow && <><Tool id="edit.undo" /><Tool id="edit.redo" /><i className="gap" /></>}
      <div className="tools-room" key={shape} data-fade={shown.fade || undefined}><Toolbar {...{ groups, hidden, isKnown, look }} context={kind} /></div>
      <Tool id="review.suggest" text={side === "words" ? labelOf("review.suggest") : undefined} className="tool-suggest" />
      <Tool id="comment.add" />
      <IconButton icon="search" label={t("shell.searchAction")} className="tool-search" text={side !== "icons" ? <kbd>{shortcutOf("view.palette")}</kbd> : undefined}
        onClick={() => execute("view.palette")} />
    </div>
  );
}

/** One stop with Tab, and the arrows inside, as a toolbar should. */
function moveWithArrows(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key === "Escape" || (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.target.closest("[popover]"))) {
    // The rest of the key would reach the text and replace what is selected.
    event.preventDefault();
    activeEditor()?.view.focus();
    return;
  }
  const direction = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  const from = event.target as HTMLElement;
  if (!direction || from.closest("[popover]") || from instanceof HTMLInputElement) return;
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled),input")].filter((item) => !item.closest("[popover]"));
  const at = stops.indexOf(from);
  if (at < 0) return;
  event.preventDefault();
  stops[(at + direction + stops.length) % stops.length].focus();
}
