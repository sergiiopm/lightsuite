/** Colors: those of the theme first, which change with it. After Doclight's ColorMenu. */
import { useState, type ReactNode } from "react";
import { t } from "@/app/i18n";
import { IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, TextField } from "@/ui";
import { activeDeck } from "~/app/session";
import { prefs, rememberColor } from "~/app/prefs";
import { seen, themeColors } from "./colors";
import { knownStyles } from "./styles";

const INK = [
  "17181A", "5B5E63", "B3261E", "C65A11", "8A6D00", "0B6B4F", "1F5FA8", "6D3F9C",
  "FFFFFF", "9A9EA5", "E0655B", "E8924A", "C9A227", "3FA583", "5B93D3", "A078C8",
];
/** Names of the theme as the slide that is seen has them. */
export function themeNames(): ReadonlyMap<string, string> {
  const deck = activeDeck();
  const known = deck && knownStyles(deck, deck.current)?.colors;
  if (known) return new Map(known);
  const colors = deck?.theme?.colors;
  return new Map(colors ? ["tx1", "bg1", "tx2", "bg2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6"].map((name, index) => [name, colors[index]]) : []);
}
function nameOf(color: string): string {
  const [name, keep, more] = color.split(" ");
  if (/^[\dA-F]{6}$/i.test(name)) return `#${name}`;
  const own = t(`look.${name}` as "look.tx1");
  if (!keep) return own;
  return more ? t("look.lighter", { name: own, percent: Math.round(Number(more) / 1000) }) : t("look.darker", { name: own, percent: 100 - Math.round(Number(keep) / 1000) });
}

function Swatches({ colors, value, names, theme, onPick }: { colors: readonly string[]; value: string | null; names: ReadonlyMap<string, string>; theme?: boolean; onPick(color: string): void }) {
  return (
    <div className={`swatches${theme ? " swatches-theme" : ""}`}>
      {colors.map((color) => (
        <button key={color} type="button" role="menuitemradio" aria-checked={value === color} tabIndex={-1} aria-label={nameOf(color)} data-tip={nameOf(color)} data-color={color}
          style={{ background: `#${seen(color, names)}` }} onClick={() => onPick(color)} />
      ))}
    </div>
  );
}

export interface ColorMenuProps {
  label: string;
  /** As the engine writes it. Null is several, and "" the one that the master leaves alone. */
  value: string | null;
  /** What the first item says, when there may be none. It picks null. */
  none?: string;
  onPick(color: string | null): void;
  icon?: "shade" | "borders";
  disabled?: boolean;
  children?: ReactNode;
  /** Under the colors. */
  more?(close: () => void): ReactNode;
}
export function ColorMenu({ label, value, none, onPick, icon, disabled, children, more }: ColorMenuProps) {
  return (
    <Menu label={label} className="color-menu" trigger={(props) => <IconButton label={label} icon={icon} disabled={disabled} {...props}>{children}</IconButton>}>
      {(close) => <><Colors value={value} none={none} onPick={(color) => {
        if (color && /^[\dA-F]{6}$/i.test(color)) rememberColor(color);
        close();
        onPick(color);
      }} />{more?.(close)}</>}
    </Menu>
  );
}
function Colors({ value, none, onPick }: Pick<ColorMenuProps, "value" | "none" | "onPick">) {
  const [hex, setHex] = useState("");
  const [names] = useState(themeNames);
  const rows = themeColors(names);
  const recent = prefs.get().recentColors.filter((color) => !INK.includes(color)).slice(0, 8);
  const code = /^#?([\dA-F]{6}|[\dA-F]{3})$/i.exec(hex.trim())?.[1];
  const full = code && (code.length === 3 ? [...code].map((digit) => digit + digit).join("") : code).toUpperCase();
  const some = { value, names, onPick };
  return (
    <>
      {none && <MenuItem checked={value === "none"} onSelect={() => onPick(null)}>{none}</MenuItem>}
      {names.size > 0 && <><MenuLabel>{t("look.themeColors")}</MenuLabel><Swatches theme colors={rows[0]} {...some} /><Swatches theme colors={rows.slice(1).flat()} {...some} /></>}
      <MenuLabel>{t("shell.otherColor")}</MenuLabel>
      <Swatches colors={INK} {...some} />
      {recent.length > 0 && <><MenuLabel>{t("shell.recentColors")}</MenuLabel><Swatches colors={recent} {...some} /></>}
      <MenuSeparator />
      <form className="color-other" onSubmit={(event) => {
        event.preventDefault();
        if (full) onPick(full);
      }}>
        <span className="color-sample" style={{ background: full ? `#${full}` : undefined }} />
        <TextField aria-label={t("shell.hex")} placeholder={t("shell.hex")} value={hex} onChange={setHex} maxLength={7} />
      </form>
    </>
  );
}
