/** The part of the bar about letters and paragraphs. The same as in Doclight where both do the same. */
import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import type { ToolGroup } from "@/shell/Toolbar";
import { IconButton, Menu, MenuItem, MenuSeparator, NumberField } from "@/ui";
import { activeDeck } from "~/app/session";
import type { Deck } from "~/app/deck";
import type { Block } from "~/app/model";
import { CommandItem, Tool } from "~/shell/Tool";
import { Glyph } from "~/shell/Glyph";
import { dressBlock, dressLetters } from "./apply";
import { ColorMenu, themeNames } from "./ColorMenu";
import { seen } from "./colors";
import { act } from "./commands";
import { FontMenu } from "./FontMenu";
import { shown } from "./state";
import { NOTHING, type Change, type Shown } from "./style";

const withDeck = (work: (deck: Deck) => void) => { const deck = activeDeck(); if (deck) work(deck); };
const letters = (change: Change) => withDeck((deck) => act(deck, dressLetters(deck, change)));
const block = (change: Block) => withDeck((deck) => act(deck, dressBlock(deck, change)));
const ALIGN_ICONS = { l: "left", ctr: "center", r: "right", just: "just" } as const;
const LINES = [1, 1.15, 1.5, 2, 2.5, 3];

function Size({ size, disabled }: { size: number | null; disabled: boolean }) {
  return (
    <div className="size" data-tip={t("shell.size")}>
      <Tool id="text.smaller" />
      <NumberField plain aria-label={t("shell.size")} value={size} min={1} max={4000} step={1} precision={1} disabled={disabled}
        onChange={(value) => withDeck((deck) => void dressLetters(deck, () => ({ size: value })))} />
      <Tool id="text.larger" />
    </div>
  );
}
function TextColor({ value, disabled }: { value: string | null; disabled: boolean }) {
  const paint = value && seen(value, themeNames());
  return (
    <ColorMenu label={t("shell.color")} value={value} disabled={disabled} onPick={(color) => color && letters(() => ({ color }))}>
      <span className="color-letter">A<i style={{ background: paint ? `#${paint}` : value === "" ? "var(--ink)" : undefined }} /></span>
    </ColorMenu>
  );
}
function More() {
  const label = t("shell.moreFormat");
  return (
    <Menu label={label} trigger={(props) => <IconButton label={label} caret {...props}><span className="glyph glyph-more">Aa</span></IconButton>}>
      <CommandItem id="text.strike" /><CommandItem id="text.superscript" /><CommandItem id="text.subscript" />
      <MenuSeparator />
      <CommandItem id="text.copyFormat" /><CommandItem id="text.pasteFormat" /><CommandItem id="text.clear" />
    </Menu>
  );
}
function AlignMenu({ align, disabled }: { align: string | null; disabled: boolean }) {
  return (
    <Menu label={t("shell.align")} trigger={(props) => (
      <IconButton label={t("shell.align")} caret disabled={disabled} {...props}><Glyph name={ALIGN_ICONS[align as keyof typeof ALIGN_ICONS] ?? "left"} /></IconButton>
    )}>
      <CommandItem id="paragraph.left" icon choice /><CommandItem id="paragraph.center" icon choice /><CommandItem id="paragraph.right" icon choice /><CommandItem id="paragraph.justify" icon choice />
    </Menu>
  );
}
function SpacingMenu({ now: { spacing, before, after }, disabled }: { now: Shown; disabled: boolean }) {
  const name = (value: number) => (value === 1 ? t("shell.single") : value === 2 ? t("shell.double") : value.toLocaleString());
  return (
    <Menu label={t("shell.spacing")} trigger={(props) => <IconButton icon="spacing" label={t("shell.spacing")} caret disabled={disabled} {...props} />}>
      {LINES.map((value) => (
        <MenuItem key={value} checked={spacing !== null && Math.abs(spacing - value) < 0.01} onSelect={() => block({ line: value })}>{name(value)}</MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem onSelect={() => block({ before: before ? 0 : 12 })}>{t(before ? "shell.noSpaceBefore" : "shell.spaceBefore")}</MenuItem>
      <MenuItem onSelect={() => block({ after: after ? 0 : 8 })}>{t(after ? "shell.noSpaceAfter" : "shell.spaceAfter")}</MenuItem>
      <MenuSeparator />
      <CommandItem id="text.more" /><CommandItem id="text.less" />
    </Menu>
  );
}

/** `links`: they are of the script. */
export function useTextTools(links: boolean): ToolGroup[] {
  const value = useStore(shown);
  const now = value ?? NOTHING;
  const off = value === null;
  return [
    { id: "font", priority: 4, gap: true, content: <FontMenu value={now.font} disabled={off} onPick={(font) => letters(() => ({ font }))} /> },
    { id: "size", priority: 7, content: <Size size={now.size} disabled={off} /> },
    { id: "letters", priority: 8, gap: true, content: (
      <>
        <Tool id="text.bold"><span className="glyph">{t("shell.boldLetter")}</span></Tool>
        <Tool id="text.italic"><span className="glyph glyph-italic">{t("shell.italicLetter")}</span></Tool>
        <Tool id="text.underline"><span className="glyph glyph-underline">{t("shell.underlineLetter")}</span></Tool>
      </>
    ) },
    { id: "colors", priority: 6, content: <TextColor value={now.color} disabled={off} /> },
    { id: "more", priority: 2, content: <More /> },
    ...(links ? [{ id: "link", priority: 4, content: <Tool id="text.link" /> }] : []),
    { id: "align", priority: 5, gap: true, content: <AlignMenu align={now.align} disabled={off} /> },
    { id: "lists", priority: 6, content: <><Tool id="text.bullets" /><Tool id="text.numbers" />{now.list && now.list !== "none" && <><Tool id="text.less" /><Tool id="text.more" /></>}</> },
    { id: "spacing", priority: 3, content: <SpacingMenu now={now} disabled={off} /> },
  ];
}
