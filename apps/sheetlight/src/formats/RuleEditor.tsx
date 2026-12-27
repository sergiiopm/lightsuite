import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { t } from "@/app/i18n";
import type { BorderStyle, EngineOp, FormatKind, FormatLimit, FormatLook, FormatRule, FormatRuleItem, IconSetName, LimitKind } from "@/engine/contract";
import { cellName, type SheetId } from "@/engine/types";
import { errorMessage } from "@/hooks/session-manager";
import { useStore } from "@/hooks/store";
import { useLocale } from "@/hooks/use-locale";
import type { WorkbookSession } from "@/hooks/workbook-session";
import { ColorField } from "@/shell/Colors";
import { useController } from "@/shell/context";
import { Button, Checkbox, Field as LabeledField, IconButton, NumberField, Select, SidePanel, TextField } from "@/ui";
import {
  KINDS, OPERATORS, PERIODS, PRESETS, SCALES, SETS, TEXT_OPERATORS, draftOf, draws, firstCell, iconCount, isOpen, isPlain, newKind, prepare, presetOf, rangesText,
  readRanges, usualLimits, withColors, type Draft, type Errors, type KindName, type KindOf, type PresetName, type ScaleName,
} from "./model";
import { Icons, lookStyle } from "./Samples";

interface EditorProps {
  session: WorkbookSession;
  sheet: SheetId;
  title: string;
  /** Null makes a new one. */
  item: { readonly index: number; readonly item: FormatRuleItem } | null;
  onDone(saved: boolean): void;
  onClose(): void;
}

/** One rule. The sheet shows it while it is written, and it is one step to undo when it is accepted. */
export function RuleEditor({ session, sheet, title, item, onDone, onClose }: EditorProps) {
  const controller = useController();
  const locale = useLocale();
  const { sheets } = useStore(session.meta).info;
  const form = useId();
  const [draft, setDraft] = useState<Draft>(() => (item ? draftOf(item.item, locale) : {
    cells: rangesText(session.selection.get().ranges, locale), kind: newKind("cell"), look: PRESETS.red, stop: false,
  }));
  /** Until something is accepted, what is still to be written is not an error. */
  const [asked, setAsked] = useState(false);
  const [refused, setRefused] = useState<{ rule: string; errors: Errors } | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<Draft>) => setDraft((before) => ({ ...before, ...patch }));
  const setKind = (kind: FormatKind) => set({ kind });

  const prepared = useMemo(() => prepare(draft, sheets, sheet, locale), [draft, sheets, sheet, locale]);
  const text = prepared.rule ? JSON.stringify(prepared.rule) : null;
  const errors: Errors = prepared.rule ? (refused?.rule === text ? refused.errors : {}) : prepared.missing && !asked ? {} : prepared.errors;
  const opOf = (rule: FormatRule): EngineOp => (item ? { type: "changeFormatRule", sheet, index: item.index, rule } : { type: "addFormatRule", sheet, rule });
  const refuse = (rule: FormatRule, error: unknown) => setRefused({ rule: JSON.stringify(rule), errors: { [fieldOf(draft.kind)]: errorMessage(error) } });

  const previewed = usePreview(session, sheet, prepared.rule ? opOf(prepared.rule) : null, (error) => { if (prepared.rule) refuse(prepared.rule, error); });

  const accept = async () => {
    setAsked(true);
    if (!prepared.rule || saving) return;
    const op = opOf(prepared.rule);
    setSaving(true);
    try {
      // What is wrong is said in its field, and not in a notice.
      await previewed.show(op);
      if (await controller.apply([op], session)) onDone(true);
    } catch (error) {
      refuse(prepared.rule, error);
    } finally {
      setSaving(false);
    }
  };

  const body = useRef<HTMLFormElement>(null);
  useEffect(() => { body.current?.querySelector("select")?.focus({ preventScroll: true }); }, []);
  const onKeyDown = (event: KeyboardEvent) => {
    // Before the panel, which would close. A list or a menu that is open keeps its Escape.
    if (event.key !== "Escape" || (event.target as Element).closest("[popover],select:open,[aria-expanded=true]")) return;
    event.preventDefault();
    event.stopPropagation();
    onDone(false);
  };

  const ranges = readRanges(draft.cells, sheets, sheet);
  const first = cellName(ranges ? firstCell(ranges) : { row: 0, col: 0 });
  const own = draws(draft.kind);
  return (
    <div className="format-editor" onKeyDownCapture={onKeyDown}>
      <SidePanel title={title} onClose={onClose} footer={(
        <div className="format-foot">
          <Button onClick={() => onDone(false)}>{t("common.cancel")}</Button>
          <Button type="submit" form={form} variant="primary">{t("common.ok")}</Button>
        </div>
      )}>
        <form ref={body} id={form} className="stack" noValidate onSubmit={(event) => { event.preventDefault(); void accept(); }}>
          <Select label={t("formats.kind")} value={draft.kind.type as KindName} options={(Object.keys(KINDS) as KindName[]).map((value) => ({ value, label: t(KINDS[value]) }))}
            onChange={(type) => { setAsked(false); setKind(newKind(type)); }} />
          <KindFields kind={draft.kind} errors={errors} first={first} onChange={setKind} />
          {!own && <LookFields look={draft.look} onChange={(look) => set({ look })} />}
          <div className="format-cells">
            <TextField label={t("formats.cells")} data-numbers value={draft.cells} error={errors.cells} onChange={(cells) => set({ cells })} />
            <IconButton label={t("formats.useSelection")} text={t("formats.useSelection")} onClick={() => set({ cells: rangesText(session.selection.get().ranges, locale) })} />
          </div>
          {!own && <Checkbox checked={draft.stop} onChange={(stop) => set({ stop })}>{t("formats.stop")}</Checkbox>}
          {errors.rule && <p className="ui-note" role="alert" data-error>{errors.rule}</p>}
        </form>
      </SidePanel>
    </div>
  );
}

/** Where to say what the engine did not accept: in the only formula that there is, or under all. */
function fieldOf(kind: FormatKind): "rule" | `value${number}` {
  const values = kind.type === "cell" ? kind.values : kind.type === "text" ? [kind.value] : kind.type === "formula" ? [kind.formula]
    : kind.type === "scale" ? kind.stops.map((stop) => stop.limit.value) : kind.type === "bar" ? [kind.min.value, kind.max.value] : kind.type === "icons" ? kind.limits.map((of) => of.value) : [];
  if (values.length === 1) return "value0";
  const formulas = values.flatMap((value, i) => (value.trim().startsWith("=") ? [i] : []));
  return formulas.length === 1 ? `value${formulas[0]}` : "rule";
}

/** Shows an edit in the sheet while the panel is open, and leaves the sheet as it was. */
function usePreview(session: WorkbookSession, sheet: SheetId, op: EngineOp | null, onError: (error: unknown) => void) {
  const text = JSON.stringify(op);
  const failed = useRef(onError);
  failed.current = onError;
  const turn = useRef(0);
  const [changes, setChanges] = useState(session.changes);
  // Any other change of the document takes the preview away.
  useEffect(() => session.dataEvents.subscribe(() => setChanges(session.changes)), [session]);
  const show = (next: EngineOp | null) => {
    turn.current += 1;
    return session.after(() => session.engine.previewFormats(session.doc, sheet, next));
  };
  useEffect(() => {
    const mine = ++turn.current;
    const timer = window.setTimeout(() => {
      if (mine !== turn.current) return;
      show(JSON.parse(text) as EngineOp | null).catch((error: unknown) => { if (turn.current === mine + 1) failed.current(error); });
    }, 90);
    return () => window.clearTimeout(timer);
  }, [text, changes, session, sheet]);
  useEffect(() => () => {
    // The document may be closing.
    show(null).catch(() => undefined);
  }, [session, sheet]);
  return { show };
}

// ------------------------------------------------------------------ fields

interface FieldsProps<K extends FormatKind = FormatKind> { kind: K; errors: Errors; onChange(kind: FormatKind): void }

function KindFields({ kind, errors, first, onChange }: FieldsProps & { first: string }) {
  const options = <T extends string>(values: readonly T[]) => values.map((value) => ({ value, label: t(`formats.${value}` as "formats.equal") }));
  const yesNo = (label: [no: "repeated" | "blank" | "error" | "top", yes: "unique" | "notBlank" | "notError" | "bottom"], value: boolean, change: (value: boolean) => void) => (
    <Select label={t("formats.condition")} value={value ? "yes" : "no"} options={[{ value: "no", label: t(`formats.${label[0]}`) }, { value: "yes", label: t(`formats.${label[1]}`) }]} onChange={(next) => change(next === "yes")} />
  );
  switch (kind.type) {
    case "cell": {
      const two = kind.values.length === 2;
      const field = (i: number, label: string) => (
        <TextField label={label} data-numbers value={kind.values[i]} error={errors[`value${i}`]} hint={two ? undefined : t("formats.valueHint", { cell: `=${first}` })}
          onChange={(value) => onChange({ ...kind, values: kind.values.map((old, at) => (at === i ? value : old)) })} />
      );
      return (
        <>
          <Select label={t("formats.condition")} value={kind.operator} options={options(OPERATORS)} onChange={(operator) => {
            const pair = operator === "between" || operator === "notBetween";
            onChange({ ...kind, operator, values: pair ? [kind.values[0], kind.values[1] ?? ""] : kind.values.slice(0, 1) });
          }} />
          {two ? <div className="pair">{field(0, t("formats.minimum"))}{field(1, t("formats.maximum"))}</div> : field(0, t("formats.value"))}
        </>
      );
    }
    case "text":
      return (
        <>
          <Select label={t("formats.condition")} value={kind.operator} options={options(TEXT_OPERATORS)} onChange={(operator) => onChange({ ...kind, operator })} />
          <TextField label={t("formats.text")} data-numbers value={kind.value} error={errors.value0} onChange={(value) => onChange({ ...kind, value })} />
        </>
      );
    case "date": return <Select label={t("formats.condition")} value={kind.period} options={options(PERIODS)} onChange={(period) => onChange({ ...kind, period })} />;
    case "repeated": return yesNo(["repeated", "unique"], kind.unique, (unique) => onChange({ ...kind, unique }));
    case "blank": return yesNo(["blank", "notBlank"], kind.not, (not) => onChange({ ...kind, not }));
    case "error": return yesNo(["error", "notError"], kind.not, (not) => onChange({ ...kind, not }));
    case "top":
      return (
        <>
          {yesNo(["top", "bottom"], kind.bottom, (bottom) => onChange({ ...kind, bottom }))}
          <NumberField label={t("formats.rank")} value={kind.rank} min={1} max={kind.percent ? 100 : 1000} precision={0} unit={kind.percent ? "%" : undefined} onChange={(rank) => onChange({ ...kind, rank })} />
          <Checkbox checked={kind.percent} onChange={(percent) => onChange({ ...kind, percent, rank: percent ? Math.min(100, kind.rank) : kind.rank })}>{t("formats.percent")}</Checkbox>
        </>
      );
    case "average":
      return <Select label={t("formats.condition")} value={kind.below ? "below" : "above"} options={options(["above", "below"])} onChange={(value) => onChange({ ...kind, below: value === "below" })} />;
    case "formula":
      return <TextField label={t("formats.formula")} data-numbers value={kind.formula} error={errors.value0} hint={t("formats.formulaHint", { cell: first })} onChange={(formula) => onChange({ ...kind, formula })} />;
    case "scale": return <ScaleFields {...{ kind, errors, onChange }} />;
    case "bar": return <BarFields {...{ kind, errors, onChange }} />;
    case "icons": return <IconFields {...{ kind, errors, onChange }} />;
    case "other": return null;
  }
}

const LIMITS: Record<LimitKind, "lMin" | "lMax" | "lAuto" | "lNum" | "lPercent" | "lPercentile" | "lFormula"> = {
  min: "lMin", max: "lMax", autoMin: "lAuto", autoMax: "lAuto", num: "lNum", percent: "lPercent", percentile: "lPercentile", formula: "lFormula",
};
const WITH_VALUE: readonly LimitKind[] = ["num", "percent", "percentile", "formula"];

/** The kind of a limit and its value. */
function LimitFields({ name, limit, kinds, error, onChange }: { name: string; limit: FormatLimit; kinds: readonly LimitKind[]; error?: string; onChange(limit: FormatLimit): void }) {
  return (
    <LabeledField label={name} error={error}>
      {(props) => (
        <div className="format-limit" data-open={isOpen(limit.kind) || undefined}>
          <Select aria-label={`${name}, ${t("formats.limit")}`} value={limit.kind} options={kinds.map((value) => ({ value, label: t(`formats.${LIMITS[value]}`) }))}
            onChange={(kind) => onChange({ ...limit, kind, value: isOpen(kind) ? "" : isOpen(limit.kind) ? USUAL[kind] ?? "" : limit.value })} />
          {!isOpen(limit.kind) && <input type="text" className="ui-input" autoComplete="off" spellCheck={false} data-numbers aria-label={`${name}, ${t("formats.value")}`} value={limit.value} onChange={(event) => onChange({ ...limit, value: event.target.value })} aria-invalid={props["aria-invalid"]} aria-describedby={props["aria-describedby"]} />}
        </div>
      )}
    </LabeledField>
  );
}
const USUAL: Partial<Record<LimitKind, string>> = { num: "0", percent: "50", percentile: "50" };

function ScaleFields({ kind, errors, onChange }: FieldsProps<KindOf<"scale">>) {
  const { stops } = kind;
  const colors = stops.map((stop) => stop.color);
  const names = stops.length === 3 ? (["minimum", "middle", "maximum"] as const) : (["minimum", "maximum"] as const);
  return (
    <>
      <div className="ui-field">
        <span className="field-name" aria-hidden="true">{t("formats.colors")}</span>
        <div className="format-presets" role="radiogroup" aria-label={t("formats.colors")}>
          {(Object.keys(SCALES) as ScaleName[]).map((name) => (
            <button key={name} type="button" role="radio" aria-checked={SCALES[name].join() === colors.join()} aria-label={t(`formats.${name}`)} data-tip={t(`formats.${name}`)}
              style={{ background: `linear-gradient(0deg, ${SCALES[name].join(", ")})` }} onClick={() => onChange({ ...kind, stops: withColors(SCALES[name], stops) })} />
          ))}
        </div>
      </div>
      <Checkbox checked={stops.length === 3} onChange={(three) => onChange({ ...kind, stops: withColors(three ? [colors[0], "#ffeb84", colors[1]] : [colors[0], colors[2]], stops) })}>{t("formats.threeColors")}</Checkbox>
      {stops.map((stop, i) => {
        const end = i === 0 ? ["min" as const] : i === stops.length - 1 ? ["max" as const] : [];
        const change = (patch: Partial<typeof stop>) => onChange({ ...kind, stops: stops.map((old, at) => (at === i ? { ...old, ...patch } : old)) });
        return (
          <div key={`${stops.length}-${i}`} className="format-stop">
            <LimitFields name={t(`formats.${names[i]}`)} limit={stop.limit} kinds={[...end, ...WITH_VALUE]} error={errors[`value${i}`]} onChange={(limit) => change({ limit })} />
            <ColorField label={t("formats.color")} value={stop.color} onChange={(color) => { if (color) change({ color }); }} />
          </div>
        );
      })}
    </>
  );
}

function BarFields({ kind, errors, onChange }: FieldsProps<KindOf<"bar">>) {
  return (
    <>
      <ColorField label={t("formats.color")} value={kind.color} onChange={(color) => { if (color) onChange({ ...kind, color }); }} />
      <Checkbox checked={kind.gradient} onChange={(gradient) => onChange({ ...kind, gradient })}>{t("formats.gradient")}</Checkbox>
      <Checkbox checked={kind.border} onChange={(border) => onChange({ ...kind, border })}>{t("formats.border")}</Checkbox>
      <Checkbox checked={kind.hideValue} onChange={(hideValue) => onChange({ ...kind, hideValue })}>{t("formats.onlyBar")}</Checkbox>
      <LimitFields name={t("formats.minimum")} limit={kind.min} kinds={["autoMin", "min", ...WITH_VALUE]} error={errors.value0} onChange={(min) => onChange({ ...kind, min })} />
      <LimitFields name={t("formats.maximum")} limit={kind.max} kinds={["autoMax", "max", ...WITH_VALUE]} error={errors.value1} onChange={(max) => onChange({ ...kind, max })} />
    </>
  );
}

function IconFields({ kind, errors, onChange }: FieldsProps<KindOf<"icons">>) {
  const count = iconCount(kind.set);
  const sets = Object.entries(SETS) as [IconSetName, (typeof SETS)[keyof typeof SETS]][];
  const known = sets.some(([set]) => set === kind.set);
  return (
    <>
      <Select label={t("formats.set")} value={kind.set} options={[...sets.map(([value, label]) => ({ value, label: t(label) })), ...(known ? [] : [{ value: kind.set, label: t("formats.otherSet") }])]}
        onChange={(set) => onChange({ ...kind, set, limits: iconCount(set) === count ? kind.limits : usualLimits(set) })} />
      <div className="format-steps">
        {Array.from({ length: count }, (_, at) => count - 1 - at).map((i) => {
          const icon = <Icons set={kind.set} only={kind.reverse ? count - 1 - i : i} size={16} />;
          if (i === 0) return <div key={i} className="format-step">{icon}<span>{t("formats.iconRest")}</span></div>;
          const limit = kind.limits[i - 1];
          const name = t("formats.iconFrom", { number: count - i });
          const error = errors[`value${i - 1}`];
          const change = (patch: Partial<FormatLimit>) => onChange({ ...kind, limits: kind.limits.map((old, index) => (index === i - 1 ? { ...old, ...patch } : old)) });
          return (
            <div key={i} className="format-step">
              {icon}
              <Select aria-label={`${name}, ${t("formats.compare")}`} value={limit.above ? "above" : "from"} options={[{ value: "from", label: "≥" }, { value: "above", label: ">" }]} onChange={(value) => change({ above: value === "above" })} />
              <input type="text" className="ui-input" autoComplete="off" spellCheck={false} data-numbers aria-label={name} aria-invalid={error ? true : undefined} value={limit.value} onChange={(event) => change({ value: event.target.value })} />
              <Select aria-label={`${name}, ${t("formats.limit")}`} value={limit.kind} options={WITH_VALUE.map((value) => ({ value, label: t(`formats.${LIMITS[value]}`) }))} onChange={(next) => change({ kind: next })} />
              {error && <p className="ui-note" data-error role="alert">{error}</p>}
            </div>
          );
        })}
      </div>
      <Checkbox checked={kind.reverse} onChange={(reverse) => onChange({ ...kind, reverse })}>{t("formats.reverse")}</Checkbox>
      <Checkbox checked={kind.hideValue} onChange={(hideValue) => onChange({ ...kind, hideValue })}>{t("formats.onlyIcon")}</Checkbox>
    </>
  );
}

const LINES: readonly BorderStyle[] = ["thin", "dashed", "dotted", "hair"];

/** The usual formats, and the rest by hand. */
function LookFields({ look, onChange }: { look: FormatLook; onChange(look: FormatLook): void }) {
  const preset = presetOf(look);
  const [open, setOpen] = useState(preset === null);
  const set = (patch: Partial<FormatLook>) => onChange(Object.fromEntries(Object.entries({ ...look, ...patch }).filter(([, value]) => value !== undefined)));
  const toggle = (name: "bold" | "italic" | "underline" | "strike", label: string, face: ReactNode) => (
    <IconButton label={label} pressed={look[name] === true} onClick={() => set({ [name]: look[name] ? undefined : true })}>{face}</IconButton>
  );
  return (
    <>
      <div className="ui-field">
        <span className="field-name" aria-hidden="true">{t("formats.format")}</span>
        <div className="format-presets" role="radiogroup" aria-label={t("formats.format")}>
          {(Object.keys(PRESETS) as PresetName[]).map((name) => (
            <button key={name} type="button" role="radio" aria-checked={name === preset} aria-label={t(`formats.${name}`)} data-tip={t(`formats.${name}`)} onClick={() => onChange(PRESETS[name])}>
              <i style={lookStyle(PRESETS[name])}>{t("formats.sample")}</i>
            </button>
          ))}
        </div>
      </div>
      <Checkbox checked={open} onChange={setOpen}>{t("formats.byHand")}</Checkbox>
      {open && (
        <>
          <div className="format-letters">
            {toggle("bold", t("cmd.format.bold"), <span className="glyph">{t("shell.bold")}</span>)}
            {toggle("italic", t("cmd.format.italic"), <span className="glyph glyph-italic">{t("shell.italic")}</span>)}
            {toggle("underline", t("cmd.format.underline"), <span className="glyph glyph-underline">{t("shell.underline")}</span>)}
            {toggle("strike", t("cmd.format.strike"), <span className="glyph glyph-strike">ab</span>)}
          </div>
          <div className="pair">
            <ColorField label={t("formats.fill")} value={look.fill ?? null} none={t("formats.noChange")} onChange={(fill) => set({ fill: fill ?? undefined })} />
            <ColorField label={t("formats.letter")} value={look.color ?? null} none={t("formats.noChange")} onChange={(color) => set({ color: color ?? undefined })} />
          </div>
          <div className="pair">
            <Select label={t("formats.line")} value={look.border?.style ?? "none"} options={[{ value: "none" as const, label: t("formats.noChange") }, ...LINES.map((value) => ({ value, label: t(`dlg.${value as "thin"}`) }))]}
              onChange={(style) => set({ border: style === "none" ? undefined : { style, color: look.border?.color ?? "#000000" } })} />
            {look.border && <ColorField label={t("shell.lineColor")} value={look.border.color} onChange={(color) => set({ border: { style: look.border!.style, color: color ?? "#000000" } })} />}
          </div>
        </>
      )}
      {isPlain(look) && <p className="ui-note">{t("formats.noLook")}</p>}
    </>
  );
}
