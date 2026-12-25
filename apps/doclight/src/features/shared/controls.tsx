/** Controls the dialogs share, over the primitives of `src/ui`. */
import { useRef, useState, type ReactNode } from "react";
import { t } from "@/app/i18n";
import type { Border } from "@/model/document";
import { Caret, Field, Menu, NumberField, Select, useClosePopover, type NumberFieldProps } from "@/ui";
import { useSettings } from "../settings/store";
import "./controls.css";
import "./messages";
import { EMU_PER_TWIP, fromTwips, toTwips, unitStep } from "./units";

type LengthProps = Omit<NumberFieldProps, "value" | "onChange" | "min" | "max" | "unit" | "step" | "precision"> & {
  /** Twips. */
  value: number | null;
  onChange(twips: number): void;
  min?: number;
  max?: number;
  /** The value is EMU instead of twips. */
  emu?: boolean;
  /** Always in points, for spacing. */
  points?: boolean;
};
export function LengthField({ value, onChange, min, max, emu, points, ...rest }: LengthProps) {
  const settings = useSettings();
  const unit = points ? "pt" : settings.unit;
  const scale = emu ? EMU_PER_TWIP : 1;
  const show = (length: number) => fromTwips(length / scale, unit);
  return (
    <NumberField
      value={value === null ? null : show(value)} unit={unit} {...unitStep(unit)} {...rest}
      min={min === undefined ? undefined : show(min)} max={max === undefined ? undefined : show(max)}
      onChange={(next) => onChange(toTwips(next, unit) * scale)}
    />
  );
}

export const Row = ({ children, columns = 2 }: { children: ReactNode; columns?: number }) =>
  <div className="fx-row" style={{ gridTemplateColumns: `repeat(${columns},minmax(0,1fr))` }}>{children}</div>;

export const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <fieldset className="fx-group"><legend>{title}</legend>{children}</fieldset>
);

export interface TabItem<T extends string> { id: T; label: string }
export function Tabs<T extends string>({ items, value, onChange, label }: { items: readonly TabItem<T>[]; value: T; onChange(id: T): void; label: string }) {
  const list = useRef<HTMLDivElement>(null);
  return (
    <div className="fx-tabs" role="tablist" aria-label={label} ref={list}
      onKeyDown={(event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const next = (items.findIndex((item) => item.id === value) + step + items.length) % items.length;
        onChange(items[next].id);
        (list.current!.children[next] as HTMLElement).focus();
      }}>
      {items.map((item) => (
        <button key={item.id} type="button" role="tab" aria-selected={item.id === value} tabIndex={item.id === value ? 0 : -1} onClick={() => onChange(item.id)}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

const SWATCHES = [
  "000000", "404040", "7F7F7F", "BFBFBF", "D9D9D9", "F2F2F2", "FFFFFF", "7F6000",
  "C00000", "FF0000", "ED7D31", "FFC000", "FFFF00", "92D050", "00B050", "385623",
  "00B0F0", "0070C0", "2F5496", "1F3864", "7030A0", "C45911", "44546A", "8EAADB",
  "FBE4D5", "FFF2CC", "E2EFD9", "DEEAF6", "D9E2F3", "EDEDED", "FADADD", "E4DFEC",
];
const isDark = (hex: string) => {
  const [r, g, b] = [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 < 140;
};
const Swatch = ({ color }: { color: string | null }) => (
  <i className="fx-swatch" data-empty={!color || undefined} data-auto={color === "auto" || undefined} style={color && color !== "auto" ? { background: `#${color}` } : undefined} />
);

export interface ColorFieldProps {
  label: string;
  /** "RRGGBB", "auto", or null for none. `undefined`: several. */
  value: string | null | undefined;
  onChange(color: string | null): void;
  /** What the first entry sets. */
  empty: "auto" | "none";
  inline?: boolean;
  disabled?: boolean;
}
function Palette({ value, onChange, empty }: Pick<ColorFieldProps, "value" | "onChange" | "empty">) {
  const close = useClosePopover();
  const [text, setText] = useState(value && value !== "auto" ? value : "");
  const pick = (color: string | null) => {
    onChange(color);
    close();
  };
  const clean = text.replace("#", "").toUpperCase();
  const valid = /^([0-9A-F]{3}|[0-9A-F]{6})$/.test(clean);
  return (
    <div className="fx-palette">
      <button type="button" className="ui-item" onClick={() => pick(empty === "auto" ? "auto" : null)}>
        <Swatch color={empty === "auto" ? "auto" : null} />{t(empty === "auto" ? "shared.auto" : "shared.noColor")}
      </button>
      <div className="fx-swatches"
        onKeyDown={(event) => {
          const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 8, ArrowUp: -8 }[event.key];
          if (!step) return;
          event.preventDefault();
          const all = [...event.currentTarget.children] as HTMLElement[];
          all[Math.max(0, Math.min(all.length - 1, all.indexOf(document.activeElement as HTMLElement) + step))]?.focus();
        }}>
        {SWATCHES.map((color) => (
          <button key={color} type="button" aria-label={`#${color}`} aria-pressed={color === value} style={{ background: `#${color}`, color: isDark(color) ? "#fff" : "#000" }} onClick={() => pick(color)} />
        ))}
      </div>
      <input className="ui-input" value={text} placeholder="#1F3864" aria-label={t("shared.hex")} spellCheck={false} aria-invalid={(text && !valid) || undefined}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          if (valid) pick(clean.length === 3 ? [...clean].map((digit) => digit + digit).join("") : clean);
        }} />
    </div>
  );
}
export function ColorField({ label, value, onChange, empty, inline, disabled }: ColorFieldProps) {
  const name = value === undefined ? t("common.mixed") : value === null ? t("shared.noColor") : value === "auto" ? t("shared.auto") : `#${value}`;
  return (
    <Field label={label} inline={inline}>
      {(props) => (
        <span className="fx-anchor">
          <Menu role="dialog" label={label} trigger={(trigger) => (
            <button type="button" className="ui-input fx-color" disabled={disabled} {...props} {...trigger}>
              {value !== undefined && <Swatch color={value} />}<span>{name}</span><Caret />
            </button>
          )}>
            <Palette value={value} onChange={onChange} empty={empty} />
          </Menu>
        </span>
      )}
    </Field>
  );
}

export const LINE_STYLES = ["none", "single", "thick", "double", "dotted", "dashed", "dotDash", "wave"] as const;
const lineOptions = () => LINE_STYLES.map((value) => ({ value: value as string, label: t(`shared.line.${value}`) }));

export const isLine = (border: Border | null | undefined): border is Border => Boolean(border && border.style !== "nil" && border.style !== "none");

/** Style, width and color of a line. */
export function LineFields({ value, onChange, allowNone = true }: { value: Border; onChange(border: Border): void; allowNone?: boolean }) {
  const options = lineOptions().filter((option) => allowNone || option.value !== "none");
  if (!options.some((option) => option.value === value.style)) options.push({ value: value.style, label: value.style });
  return (
    <Row columns={3}>
      <Select label={t("shared.style")} value={value.style} options={options} onChange={(style) => onChange({ ...value, style })} />
      <NumberField label={t("shared.width")} value={value.size / 8} min={0.25} max={6} step={0.25} unit="pt" onChange={(size) => onChange({ ...value, size: Math.round(size * 8) })} />
      <ColorField label={t("shared.color")} empty="auto" value={value.color} onChange={(color) => onChange({ ...value, color: color ?? "auto" })} />
    </Row>
  );
}

const CSS_LINE: Record<string, string> = { double: "double", dotted: "dotted", dashed: "dashed", dotDash: "dashed", wave: "solid" };
export const lineCss = (border: Border | null | undefined): string | undefined =>
  isLine(border) ? `${Math.max(border.style === "double" ? 3 : 1, Math.round((border.size / 8) * (4 / 3)))}px ${CSS_LINE[border.style] ?? "solid"} ${border.color === "auto" ? "currentColor" : `#${border.color}`}` : undefined;
