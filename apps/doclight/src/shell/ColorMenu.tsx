import { useState, type ReactNode } from "react";
import { t } from "@/app/i18n";
import { prefs, rememberColor } from "@/app/prefs";
import { activeDocument } from "@/app/session";
import { IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, TextField } from "@/ui";
import type { IconName } from "@/ui/icons";
import { documentColors } from "./format";

const INK = [
  "17181A", "5B5E63", "B3261E", "C65A11", "8A6D00", "0B6B4F", "1F5FA8", "6D3F9C",
  "FFFFFF", "9A9EA5", "E0655B", "E8924A", "C9A227", "3FA583", "5B93D3", "A078C8",
];
const PASTEL = [
  "FFF2A8", "FFD9B8", "FFD0D0", "F6D3E8", "E6DBF5", "CFE3FA", "D3F0E2", "E4E5E7",
  "FFE24D", "FFB06B", "FF9C9C", "EE9FCB", "C6A9EC", "93C2F5", "8FDDB7", "BFC2C7",
];

function Swatches({ colors, value, onPick }: { colors: string[]; value: string | null; onPick(color: string): void }) {
  return (
    <div className="swatches">
      {colors.map((color) => (
        <button
          key={color} type="button" role="menuitemradio" aria-checked={value?.toUpperCase() === color} tabIndex={-1} aria-label={`#${color}`}
          data-tip={`#${color}`} style={{ background: `#${color}` }} onClick={() => onPick(color)}
        />
      ))}
    </div>
  );
}

export interface ColorMenuProps {
  label: string;
  /** RRGGBB, "auto", or null when there is none or there are several. */
  value: string | null;
  /** `null` is the first item: automatic or no color. */
  onPick(color: string | null): void;
  palette: "ink" | "pastel";
  /** Marks whose colors are offered as those of the document. */
  marks: readonly string[];
  icon?: IconName;
  children?: ReactNode;
  disabled?: boolean;
}

export function ColorMenu({ label, value, onPick, palette, marks, icon, children, disabled }: ColorMenuProps) {
  return (
    <Menu label={label} className="color-menu" trigger={(props) => (
      <IconButton label={label} icon={icon} disabled={disabled} {...props}>{children}</IconButton>
    )}>
      {(close) => <Colors {...{ value, palette, marks }} onPick={(color) => {
        if (color && /^[\dA-F]{6}$/i.test(color)) rememberColor(color);
        close();
        onPick(color);
      }} />}
    </Menu>
  );
}

function Colors({ value, onPick, palette, marks }: Pick<ColorMenuProps, "value" | "onPick" | "palette" | "marks">) {
  const [hex, setHex] = useState("");
  const [used] = useState(() => {
    const { editor } = activeDocument()!;
    return documentColors(editor, marks);
  });
  const recent = prefs.get().recentColors.filter((color) => !used.includes(color));
  const code = /^#?([\dA-F]{6}|[\dA-F]{3})$/i.exec(hex.trim())?.[1];
  const full = code && (code.length === 3 ? [...code].map((digit) => digit + digit).join("") : code).toUpperCase();
  return (
    <>
      <MenuItem onSelect={() => onPick(null)}>{t(palette === "ink" ? "shell.automatic" : "shell.noColor")}</MenuItem>
      <Swatches colors={palette === "ink" ? INK : PASTEL} value={value} onPick={onPick} />
      {used.length > 0 && <><MenuLabel>{t("shell.documentColors")}</MenuLabel><Swatches colors={used} value={value} onPick={onPick} /></>}
      {recent.length > 0 && <><MenuLabel>{t("shell.recentColors")}</MenuLabel><Swatches colors={recent} value={value} onPick={onPick} /></>}
      <MenuSeparator />
      <form className="color-other" onSubmit={(event) => {
        event.preventDefault();
        if (full) onPick(full);
      }}>
        <span className="color-sample" style={{ background: full ? `#${full}` : undefined }} />
        <TextField aria-label={t("shell.hex")} placeholder={t("shell.otherColor")} value={hex} onChange={setHex} maxLength={7} />
      </form>
    </>
  );
}
