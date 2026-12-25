import { useState, type ReactNode } from "react";
import { t } from "@/app/i18n";
import type { BorderPreset, BorderStyle, HAlign, VAlign } from "@/engine/contract";
import { activeIsMerged } from "@/hooks/actions/format-actions";
import type { FormatCellsTab } from "@/hooks/app-controller";
import { MAX_DECIMALS, formatCellsOps, formatDraft, numberCode, type FormatDraft, type NumberDraft } from "@/hooks/format-cells";
import { FONT_SIZES } from "@/hooks/selection-ops";
import {
  CATEGORIES, CURRENCY_SYMBOLS, CUSTOM_CODES, DATE_CODES, FRACTION_CODES, NEGATIVE_STYLES, TIME_CODES, categoryLabel, delocalizeCode, formatPreview, localizeCode,
  type NumberCategory,
} from "@/lib/number-formats";
import { Button, Checkbox, Dialog, Field, NumberField, Select, TextField } from "@/ui";
import { ColorField, Colors } from "../Colors";
import { useController } from "../context";
import { familiesWith } from "../fonts";
import { Choices, OkCancel, type CloseProps } from "./parts";

const TABS = [["number", "dlg.tabNumber"], ["alignment", "dlg.tabAlignment"], ["font", "dlg.tabFont"], ["border", "dlg.tabBorder"], ["fill", "dlg.tabFill"]] as const;
const H = { general: "dlg.hGeneral", left: "dlg.hLeft", center: "dlg.hCenter", right: "dlg.hRight", fill: "dlg.hFill", justify: "dlg.hJustify", centerContinuous: "dlg.hAcross" } as const;
const V = { top: "dlg.vTop", middle: "dlg.vMiddle", bottom: "dlg.vBottom" } as const;
const LINES = ["thin", "hair", "dotted", "dashed", "medium", "thick", "double"] as const;
const BORDERS = {
  none: "dlg.bNone", outer: "dlg.bOuter", inner: "dlg.bInner", all: "dlg.bAll", top: "dlg.bTop", bottom: "dlg.bBottom", left: "dlg.bLeft", right: "dlg.bRight",
  innerHorizontal: "dlg.bInnerH", innerVertical: "dlg.bInnerV",
} as const;
type Key = Parameters<typeof t>[0];
const optionsOf = <T extends string>(names: Partial<Record<T, Key>>) => (Object.entries(names) as [T, Key][]).map(([value, key]) => ({ value, label: t(key) }));

interface TabProps { draft: FormatDraft; onChange(draft: FormatDraft): void }

/** Number, alignment, font, borders and fill of the selection (Ctrl+1). */
export function FormatCellsDialog({ tab, onClose }: CloseProps & { tab: FormatCellsTab }) {
  const controller = useController();
  // It edits what the active cell had when it was opened.
  const [cell] = useState(() => controller.activeCell.get());
  const [initial] = useState(() => formatDraft(cell?.format ?? null, controller.settings.get().defaultFont, activeIsMerged(controller)));
  const [draft, setDraft] = useState(initial);
  const [current, setCurrent] = useState(tab);
  const sample = cell?.value.type === "number" || cell?.value.type === "text" ? cell.value.value : 1234.5678;
  const Page = { number: NumberTab, alignment: AlignmentTab, font: FontTab, border: BorderTab, fill: FillTab }[current];
  return (
    <Dialog title={t("dlg.formatCells")} width={580} onClose={onClose} footer={<OkCancel onClose={onClose} />} onSubmit={() => {
      const { selection } = controller;
      onClose();
      const ops = selection ? formatCellsOps(selection.sheet, selection.ranges, initial, draft) : [];
      if (ops.length) void controller.apply(ops);
    }}>
      <div className="pages" role="tablist" aria-label={t("dlg.formatCells")} onKeyDown={(event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        const at = (TABS.findIndex(([id]) => id === current) + step + TABS.length) % TABS.length;
        setCurrent(TABS[at][0]);
        event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[at].focus();
      }}>
        {TABS.map(([id, name]) => (
          <button key={id} type="button" role="tab" aria-selected={id === current} tabIndex={id === current ? 0 : -1} data-autofocus={id === current ? "" : undefined} onClick={() => setCurrent(id)}>{t(name)}</button>
        ))}
      </div>
      <div className="page" role="tabpanel"><Page draft={draft} onChange={setDraft} sample={sample} /></div>
    </Dialog>
  );
}

function NumberTab({ draft: { number, ...rest }, sample, onChange }: TabProps & { sample: number | string }) {
  const set = (patch: Partial<NumberDraft>) => onChange({ ...rest, number: { ...number, ...patch } });
  const { category } = number;
  const { text, color } = formatPreview(sample, numberCode(number));
  const has = (...list: NumberCategory[]) => list.includes(category);
  const shown = (codes: readonly string[]) => codes.map((code) => ({ value: code, label: formatPreview(typeof sample === "number" ? sample : 45658.5, code).text }));
  return (
    <div className="number-page">
      <Choices label={t("dlg.category")} value={category} options={CATEGORIES.map((value) => ({ value, label: categoryLabel(value) }))}
        onChange={(value) => set({ category: value as NumberCategory, customCode: value === "custom" ? number.customCode : numberCode({ ...number, category: value as NumberCategory }) })} />
      <div className="stack">
        <Field label={t("dlg.sample")}>{({ id }) => <output id={id} className="sample" style={{ color: color ?? undefined }}>{text || " "}</output>}</Field>
        {has("general") && <p className="ui-note">{t("dlg.generalNote")}</p>}
        {has("text") && <p className="ui-note">{t("dlg.textNote")}</p>}
        {has("number", "currency", "accounting", "percent", "scientific") && (
          <div className="pair">
            <NumberField label={t("dlg.decimals")} value={number.decimals} min={0} max={MAX_DECIMALS} precision={0} onChange={(decimals) => set({ decimals })} />
            {has("currency", "accounting") && (
              <Select label={t("dlg.symbol")} value={number.symbol || "none"} options={CURRENCY_SYMBOLS.map(({ id, label }) => ({ value: id || "none", label }))}
                onChange={(symbol) => set({ symbol: symbol === "none" ? "" : symbol })} />
            )}
          </div>
        )}
        {has("number") && <Checkbox checked={number.thousands} onChange={(thousands) => set({ thousands })}>{t("dlg.thousands")}</Checkbox>}
        {has("number", "currency") && (
          <Labeled label={t("dlg.negatives")}>
            <Choices label={t("dlg.negatives")} value={number.negative} options={NEGATIVE_STYLES.map(({ id, label }) => ({ value: id, label, red: id === "red" || id === "redParens" }))}
              onChange={(negative) => set({ negative: negative as NumberDraft["negative"] })} />
          </Labeled>
        )}
        {has("custom") && <TextField data-numbers label={t("dlg.type")} value={localizeCode(number.customCode)} onChange={(code) => set({ customCode: delocalizeCode(code) })} />}
        {has("custom") && <Choices label={t("dlg.type")} value={number.customCode} options={CUSTOM_CODES.map((value) => ({ value, label: localizeCode(value) }))} onChange={(customCode) => set({ customCode })} />}
        {has("date") && <Labeled label={t("dlg.type")}><Choices label={t("dlg.type")} value={number.dateCode} options={shown(DATE_CODES)} onChange={(dateCode) => set({ dateCode })} /></Labeled>}
        {has("time") && <Labeled label={t("dlg.type")}><Choices label={t("dlg.type")} value={number.timeCode} options={shown(TIME_CODES)} onChange={(timeCode) => set({ timeCode })} /></Labeled>}
        {has("fraction") && (
          <Labeled label={t("dlg.type")}><Choices label={t("dlg.type")} value={number.fractionCode} options={FRACTION_CODES.map(({ code, label }) => ({ value: code, label }))} onChange={(fractionCode) => set({ fractionCode })} /></Labeled>
        )}
      </div>
    </div>
  );
}

const Labeled = ({ label, children }: { label: string; children: ReactNode }) => <div className="ui-field"><span className="field-name" aria-hidden="true">{label}</span>{children}</div>;

function AlignmentTab({ draft, onChange }: TabProps) {
  const { alignment } = draft;
  const set = (patch: Partial<FormatDraft["alignment"]>) => onChange({ ...draft, alignment: { ...alignment, ...patch } });
  const vertical = alignment.rotation === 255;
  return (
    <div className="pair">
      <div className="stack">
        <Select label={t("dlg.horizontal")} value={alignment.hAlign} options={optionsOf<HAlign>(H)} onChange={(hAlign) => set({ hAlign })} />
        <Select label={t("dlg.vertical")} value={alignment.vAlign} options={optionsOf<VAlign>(V)} onChange={(vAlign) => set({ vAlign })} />
        <NumberField label={t("dlg.indent")} value={alignment.indent} min={0} max={15} precision={0} onChange={(indent) => set({ indent })} />
      </div>
      <div className="stack">
        <NumberField label={`${t("dlg.rotation")} (${t("dlg.degrees")})`} value={vertical ? 0 : alignment.rotation} min={-90} max={90} precision={0} disabled={vertical} onChange={(rotation) => set({ rotation })} />
        <Checkbox checked={vertical} onChange={(on) => set({ rotation: on ? 255 : 0 })}>{t("dlg.verticalText")}</Checkbox>
        <Checkbox checked={alignment.wrap} onChange={(wrap) => set({ wrap })}>{t("dlg.wrap")}</Checkbox>
        <Checkbox checked={alignment.shrinkToFit} onChange={(shrinkToFit) => set({ shrinkToFit })}>{t("dlg.shrink")}</Checkbox>
        <Checkbox checked={alignment.merge} onChange={(merge) => set({ merge })}>{t("dlg.merge")}</Checkbox>
      </div>
    </div>
  );
}

function FontTab({ draft, onChange }: TabProps) {
  const { font } = draft;
  const set = (patch: Partial<FormatDraft["font"]>) => onChange({ ...draft, font: { ...font, ...patch } });
  const sizes = FONT_SIZES.includes(font.size) ? FONT_SIZES : [...FONT_SIZES, font.size].sort((a, b) => a - b);
  const style = font.bold ? (font.italic ? "boldItalic" : "bold") : font.italic ? "italic" : "regular";
  const lines = [font.underline !== "none" && "underline", font.strike && "line-through"].filter(Boolean).join(" ");
  return (
    <div className="stack">
      <div className="font-row">
        <Select label={t("dlg.font")} value={font.family} options={familiesWith(font.family).map((value) => ({ value, label: value }))} onChange={(family) => set({ family })} />
        <Select label={t("dlg.fontStyle")} value={style} options={optionsOf({ regular: "dlg.regular", italic: "dlg.italic", bold: "dlg.bold", boldItalic: "dlg.boldItalic" })}
          onChange={(next) => set({ bold: next.startsWith("bold"), italic: /italic/i.test(next) })} />
        <Select label={t("dlg.size")} value={String(font.size)} options={sizes.map((size) => ({ value: String(size), label: String(size) }))} onChange={(size) => set({ size: Number(size) })} />
      </div>
      <div className="pair">
        <Select label={t("dlg.underline")} value={font.underline} options={optionsOf({ none: "dlg.uNone", single: "dlg.uSingle", double: "dlg.uDouble" })} onChange={(underline) => set({ underline })} />
        <ColorField label={t("dlg.color")} value={font.color} none={t("shell.automatic")} onChange={(color) => set({ color })} />
      </div>
      <Checkbox checked={font.strike} onChange={(strike) => set({ strike })}>{t("dlg.strike")}</Checkbox>
      <div className="cell-sample" role="img" aria-label={t("dlg.preview")}>
        <span style={{
          fontFamily: `"${font.family}"`, fontSize: `${Math.min(font.size, 28)}pt`, fontWeight: font.bold ? 700 : 400, fontStyle: font.italic ? "italic" : "normal",
          textDecorationLine: lines || "none", textDecorationStyle: font.underline === "double" ? "double" : "solid", color: font.color ?? undefined, background: draft.fill ?? undefined,
        }}>AaBbCcYyZz</span>
      </div>
    </div>
  );
}

function BorderTab({ draft, onChange }: TabProps) {
  const [style, setStyle] = useState<BorderStyle>("thin");
  const [color, setColor] = useState("#000000");
  const name = (preset: BorderPreset) => (preset in BORDERS ? t(BORDERS[preset as keyof typeof BORDERS]).toLocaleLowerCase() : preset);
  return (
    <div className="stack">
      <div className="pair">
        <Select<BorderStyle> label={t("shell.lineStyle")} value={style} options={LINES.map((value) => ({ value: value as BorderStyle, label: t(`dlg.${value}`) }))} onChange={setStyle} />
        <ColorField label={t("shell.lineColor")} value={color} onChange={(next) => setColor(next ?? "#000000")} />
      </div>
      <p className="ui-note">{t("dlg.borderHint")}</p>
      <div className="border-buttons">
        {optionsOf<keyof typeof BORDERS>(BORDERS).map(({ value, label }) => (
          <Button key={value} onClick={() => onChange({ ...draft, borders: [...draft.borders, { preset: value, style, color }] })}><BorderSketch preset={value} />{label}</Button>
        ))}
      </div>
      {draft.borders.length > 0 && (
        <div className="border-pending">
          <p>{t("dlg.borderPending", { list: draft.borders.map(({ preset }) => name(preset)).join(", ") })}</p>
          <Button onClick={() => onChange({ ...draft, borders: [] })}>{t("dlg.undoBorders")}</Button>
        </div>
      )}
    </div>
  );
}

/** Four cells with the chosen lines in ink and the others faint. */
const SKETCH: Record<keyof typeof BORDERS, string> = {
  none: "", outer: "M2.5 2.5H17.5V17.5H2.5Z", inner: "M10 3V17M3 10H17", all: "M2.5 2.5H17.5V17.5H2.5ZM10 3V17M3 10H17", top: "M2 2.5H18", bottom: "M2 17.5H18",
  left: "M2.5 2V18", right: "M17.5 2V18", innerHorizontal: "M3 10H17", innerVertical: "M10 3V17",
};
const BorderSketch = ({ preset }: { preset: keyof typeof BORDERS }) => (
  <svg className="icon" viewBox="0 0 20 20" aria-hidden="true"><path className="sketch" d={SKETCH.all} /><path className="icon-stroke" d={SKETCH[preset]} /></svg>
);

function FillTab({ draft, onChange }: TabProps) {
  return (
    <div className="pair fill-page">
      <div role="group" aria-label={t("dlg.background")}><Colors value={draft.fill} none={t("shell.noFill")} onPick={(fill) => onChange({ ...draft, fill })} /></div>
      <div className="stack">
        <span className="field-name">{t("dlg.sample")}</span>
        <div className="cell-sample" style={{ background: draft.fill ?? undefined }}><span style={{ color: draft.font.color ?? undefined }}>AaBbCcYyZz</span></div>
      </div>
    </div>
  );
}
