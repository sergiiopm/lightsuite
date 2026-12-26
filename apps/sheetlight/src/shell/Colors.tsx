import { useEffect, useRef, useState } from "react";
import { t } from "@/app/i18n";
import { Field, Menu, MenuItem, MenuLabel, MenuSeparator, TextField } from "@/ui";

/** The "Office" theme of Excel: the base row, its tints and shades, and the standard colors. */
const THEME = `ffffff 000000 e7e6e6 44546a 4472c4 ed7d31 a5a5a5 ffc000 5b9bd5 70ad47
f2f2f2 7f7f7f d0cece d6dce4 d9e2f3 fbe5d5 ededed fff2cc deebf6 e2efd9
d8d8d8 595959 aeabab adb9ca b4c6e7 f7cbac dbdbdb fee599 bdd7ee c5e0b3
bfbfbf 3f3f3f 757070 8496b0 8eaadb f4b183 c9c9c9 ffd965 9cc3e5 a8d08d
a5a5a5 262626 3a3838 323f4f 2f5496 c55a11 7b7b7b bf9000 2e75b5 538135
7f7f7f 0c0c0c 171616 222a35 1f3864 833c0b 525252 7f6000 1e4e79 375623`.split(/\s/).map((color) => `#${color}`);
const STANDARD = ["#c00000", "#ff0000", "#ffc000", "#ffff00", "#92d050", "#00b050", "#00b0f0", "#0070c0", "#002060", "#7030a0"];

function Swatches({ colors, value, onPick }: { colors: readonly string[]; value: string | null; onPick(color: string): void }) {
  return (
    <div className="swatches office">
      {colors.map((color, index) => (
        <button key={index} type="button" role="menuitemradio" aria-checked={value?.toLowerCase() === color} tabIndex={-1} aria-label={color.toUpperCase()}
          data-tip={color.toUpperCase()} style={{ background: color }} onMouseDown={(event) => event.preventDefault()} onClick={() => onPick(color)} />
      ))}
    </div>
  );
}

export interface ColorsProps {
  /** #rrggbb, or null when there is none. */
  value: string | null;
  /** Name of "no color". Without it, a color has to be chosen. */
  none?: string;
  onPick(color: string | null): void;
}

export function Colors({ value, none, onPick }: ColorsProps) {
  const [hex, setHex] = useState("");
  const code = /^#?([\da-f]{6}|[\da-f]{3})$/i.exec(hex.trim())?.[1].toLowerCase();
  const full = code && `#${code.length === 3 ? [...code].map((digit) => digit + digit).join("") : code}`;
  const picker = useRef<HTMLInputElement>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  // `change` fires once, when the picker of the system closes. The one of React fires on every step.
  useEffect(() => {
    const input = picker.current!;
    const changed = () => pick.current(input.value);
    input.addEventListener("change", changed);
    return () => input.removeEventListener("change", changed);
  }, []);
  // Not a form: this is also shown inside dialogs, which are one.
  const other = () => { if (full) onPick(full); };
  return (
    <>
      {none && <MenuItem onSelect={() => onPick(null)}>{none}</MenuItem>}
      <MenuLabel>{t("shell.themeColors")}</MenuLabel>
      <Swatches colors={THEME} value={value} onPick={onPick} />
      <MenuLabel>{t("shell.standardColors")}</MenuLabel>
      <Swatches colors={STANDARD} value={value} onPick={onPick} />
      <MenuSeparator />
      <div className="color-other" onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        other();
      }}>
        <input ref={picker} type="color" className="color-sample" aria-label={t("shell.pickColor")} data-tip={t("shell.pickColor")} defaultValue={value ?? "#000000"} />
        <TextField aria-label={t("shell.hex")} placeholder={t("shell.otherColor")} value={hex} onChange={setHex} maxLength={7} />
      </div>
    </>
  );
}

/** A color as the field of a dialog. */
export function ColorField({ label, value, none, onChange }: { label: string; value: string | null; none?: string; onChange(color: string | null): void }) {
  return (
    <Field label={label}>
      {(props) => (
        <Menu label={label} className="color-menu" trigger={(trigger) => (
          <button type="button" className="ui-input color-field" {...props} {...trigger}>
            <i className="color-sample" style={{ background: value ?? undefined }} />{value?.toUpperCase() ?? none}
          </button>
        )}>
          {(close) => <Colors value={value} none={none} onPick={(color) => { close(); onChange(color); }} />}
        </Menu>
      )}
    </Field>
  );
}
