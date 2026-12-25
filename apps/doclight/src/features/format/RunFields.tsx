/** Character formatting, for the font dialog and the styles. */
import { useEffect, useId, useState } from "react";
import { backend } from "@/app/backend";
import { t } from "@/app/i18n";
import type { RunPatch } from "@/editor/core";
import type { RunProps } from "@/model/document";
import { Checkbox, Field, NumberField, Select } from "@/ui";
import { ColorField, Group, Row } from "../shared/controls";
import "./messages";

export interface FieldsProps<T, P> {
  /** What is in effect. */
  value: T;
  mixed?: ReadonlySet<keyof T>;
  onChange(patch: P): void;
}
let fonts: Promise<string[]> | null = null;

export function FontField({ value, onChange, label }: { value: string | null; onChange(font: string): void; label: string }) {
  const [text, setText] = useState(value ?? "");
  const [all, setAll] = useState<string[]>([]);
  const list = useId();
  useEffect(() => setText(value ?? ""), [value]);
  useEffect(() => void (fonts ??= backend.installedFonts().catch(() => [])).then(setAll), []);
  const save = (font: string) => { if (font.trim() && font.trim() !== value) onChange(font.trim()); };
  return (
    <Field label={label}>
      {(props) => (
        <>
          <input className="ui-input" list={list} value={text} placeholder={value === null ? t("common.mixed") : undefined} autoComplete="off" spellCheck={false} {...props}
            onChange={(event) => {
              setText(event.target.value);
              if (all.includes(event.target.value)) save(event.target.value);
            }}
            onFocus={(event) => event.target.select()} onBlur={() => save(text)} onKeyDown={(event) => { if (event.key === "Enter") save(text); }} />
          <datalist id={list}>{all.map((font) => <option key={font} value={font} />)}</datalist>
        </>
      )}
    </Field>
  );
}

const UNDERLINES = ["none", "single", "words", "double", "thick", "dotted", "dash", "dotDash", "dotDotDash", "wave"] as const;
const WEIGHTS = ["regular", "bold", "italic", "boldItalic"] as const;
const EFFECTS = ["strike", "doubleStrike", "superscript", "subscript", "smallCaps", "caps", "hidden"] as const;
/** Names of the languages, in the language of the interface. */
const LANGUAGES = ["es-ES", "es-MX", "en-US", "en-GB", "ca-ES", "gl-ES", "eu-ES", "fr-FR", "de-DE", "it-IT", "pt-PT", "pt-BR", "nl-NL", "pl-PL", "ro-RO", "sv-SE", "da-DK", "nb-NO", "fi-FI", "cs-CZ", "el-GR", "tr-TR", "ru-RU", "uk-UA", "ar-SA", "he-IL", "zh-CN", "ja-JP", "ko-KR"];

export function RunFields({ value, mixed, onChange }: FieldsProps<RunProps, RunPatch>) {
  const isMixed = (...keys: (keyof RunProps)[]) => keys.some((key) => mixed?.has(key));
  const weight = isMixed("bold", "italic") ? null : value.bold ? (value.italic ? "boldItalic" : "bold") : value.italic ? "italic" : "regular";
  const underline = isMixed("underline") ? null : value.underline?.style ?? "none";
  const has = (effect: (typeof EFFECTS)[number]): boolean | "mixed" => {
    if (effect === "superscript" || effect === "subscript") return isMixed("vertAlign") ? "mixed" : value.vertAlign === effect;
    return isMixed(effect) ? "mixed" : Boolean(value[effect]);
  };
  const names = new Intl.DisplayNames(document.documentElement.lang || "es", { type: "language" });
  const languages = value.lang && !LANGUAGES.includes(value.lang) ? [value.lang, ...LANGUAGES] : LANGUAGES;
  return (
    <>
      <div className="fx-row" style={{ gridTemplateColumns: "2fr 1.3fr 1.1fr" }}>
        <FontField label={t("format.font.family")} value={isMixed("font") ? null : value.font ?? ""} onChange={(font) => onChange({ font })} />
        <Select label={t("format.font.weight")} value={weight} options={WEIGHTS.map((id) => ({ value: id, label: t(`format.font.${id}`) }))}
          onChange={(id) => onChange({ bold: id === "bold" || id === "boldItalic", italic: id === "italic" || id === "boldItalic" })} />
        <NumberField label={t("format.font.size")} unit="pt" value={isMixed("size") || !value.size ? null : value.size / 2} min={1} max={1638} step={1} precision={1}
          onChange={(size) => onChange({ size: Math.round(size * 2) })} />
      </div>
      <Row>
        <ColorField label={t("format.font.color")} empty="auto" value={isMixed("color") ? undefined : value.color ?? "auto"} onChange={(color) => onChange({ color: color ?? "auto" })} />
        <ColorField label={t("format.font.shading")} empty="none" value={isMixed("shading") ? undefined : value.shading && value.shading !== "auto" ? value.shading : null}
          onChange={(shading) => onChange({ shading })} />
        <Select label={t("format.font.underline")} value={underline}
          options={[...UNDERLINES.map((id) => ({ value: id as string, label: t(`format.u.${id}`) })), ...(underline && !(UNDERLINES as readonly string[]).includes(underline) ? [{ value: underline, label: underline }] : [])]}
          onChange={(style) => onChange({ underline: { style, ...(value.underline?.color && { color: value.underline.color }) } })} />
        <ColorField label={t("format.font.underlineColor")} empty="auto" disabled={underline === "none"} value={value.underline?.color ?? "auto"}
          onChange={(color) => onChange({ underline: { style: value.underline?.style ?? "single", ...(color && color !== "auto" && { color }) } })} />
      </Row>
      <Group title={t("format.font.effects")}>
        <Row columns={3}>
          {EFFECTS.map((effect) => (
            <Checkbox key={effect} checked={has(effect)} onChange={(on) => onChange(
              effect === "superscript" || effect === "subscript" ? { vertAlign: on ? effect : null }
                // The two kinds of strike, and the two of capitals, exclude each other.
                : { [effect]: on, ...(on && effect === "strike" && value.doubleStrike && { doubleStrike: false }), ...(on && effect === "doubleStrike" && value.strike && { strike: false }),
                  ...(on && effect === "caps" && value.smallCaps && { smallCaps: false }), ...(on && effect === "smallCaps" && value.caps && { caps: false }) })}>
              {t(`format.font.${effect}`)}
            </Checkbox>
          ))}
        </Row>
      </Group>
      <Row>
        <NumberField label={t("format.font.spacing")} unit="pt" value={isMixed("letterSpacing") ? null : (value.letterSpacing ?? 0) / 20} min={-20} max={100} step={0.1} precision={2}
          onChange={(size) => onChange({ letterSpacing: Math.round(size * 20) || null })} />
        <Select label={t("format.font.lang")} value={isMixed("lang") ? null : value.lang ?? ""}
          options={[{ value: "", label: t("format.font.langDefault") }, ...languages.map((id) => ({ value: id, label: names.of(id) ?? id }))]} onChange={(lang) => onChange({ lang: lang || null })} />
      </Row>
    </>
  );
}
