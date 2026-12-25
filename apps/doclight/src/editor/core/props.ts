/** Conversion between contract property objects and the marks / attributes that hold direct formatting. */
import type { Attrs, Mark, Schema } from "@tiptap/pm/model";
import type { MarkJson, ParagraphProps, RunProps } from "@/model/document";

export const PARAGRAPH_KEYS = [
  "align", "indentLeft", "indentRight", "firstLine", "spaceBefore", "spaceAfter", "line",
  "contextualSpacing", "keepNext", "keepLines", "pageBreakBefore", "widowControl", "outlineLevel",
  "shading", "borders", "tabs", "numbering",
] as const satisfies readonly (keyof ParagraphProps)[];

/** Properties a style can switch on and direct formatting can switch off. */
export const TOGGLE_KEYS = ["bold", "italic", "strike", "doubleStrike", "caps", "smallCaps", "hidden"] as const;
export type ToggleKey = (typeof TOGGLE_KEYS)[number];

export const VALUE_KEYS = [
  "color", "highlight", "shading", "size", "vertAlign", "letterSpacing", "lang",
] as const;

export const RUN_KEYS = [...TOGGLE_KEYS, "underline", ...VALUE_KEYS, "font"] as const satisfies readonly (keyof RunProps)[];
export type RunKey = (typeof RUN_KEYS)[number];

const TOGGLES = new Set<string>(TOGGLE_KEYS);
/** Marks removed by "clear formatting". Links, comments and tracked changes are content, not formatting. */
export const FORMAT_MARKS: readonly string[] = [...RUN_KEYS, "charStyle", "rawRPr"];

/** `numId` meaning "no numbering", as in Word. Attribute `null` means inherited. */
export const NO_NUMBERING = "0";

export function runKeyToMarkAttrs(key: RunKey, value: unknown): Attrs {
  if (TOGGLES.has(key)) return { on: Boolean(value) };
  if (key === "underline") {
    const underline = value as RunProps["underline"];
    return { style: underline?.style ?? "single", color: underline?.color ?? null };
  }
  if (key === "font") return { name: value };
  return { value };
}

export function markToRunValue(name: string, attrs: Attrs): unknown {
  if (TOGGLES.has(name)) return attrs.on as boolean;
  if (name === "underline") {
    return attrs.color ? { style: attrs.style, color: attrs.color } : { style: attrs.style };
  }
  if (name === "font") return attrs.name;
  return attrs.value;
}

const RUN_KEY_SET = new Set<string>(RUN_KEYS);
export const isRunKey = (name: string): name is RunKey => RUN_KEY_SET.has(name);

/** Direct run properties held by a mark set. */
export function marksToRunProps(marks: readonly Mark[]): RunProps {
  const run: Record<string, unknown> = {};
  for (const mark of marks) {
    if (isRunKey(mark.type.name)) run[mark.type.name] = markToRunValue(mark.type.name, mark.attrs);
  }
  return run as RunProps;
}

export function runPropsToMarks(schema: Schema, run: RunProps): Mark[] {
  return runPropsToMarkJson(run).map((mark) => schema.marks[mark.type].create(mark.attrs));
}

export function runPropsToMarkJson(run: RunProps): MarkJson[] {
  const marks: MarkJson[] = [];
  for (const key of RUN_KEYS) {
    const value = run[key];
    if (value !== undefined && value !== null) {
      marks.push({ type: key, attrs: { ...runKeyToMarkAttrs(key, value) } });
    }
  }
  return marks;
}

/** Direct paragraph properties held by a paragraph's attributes. */
export function attrsToParagraphProps(attrs: Attrs): ParagraphProps {
  const props: Record<string, unknown> = {};
  for (const key of PARAGRAPH_KEYS) {
    const value: unknown = attrs[key];
    if (value !== null && value !== undefined) props[key] = value;
  }
  return props as ParagraphProps;
}

export const charStyleOf = (marks: readonly Mark[]): string | null =>
  (marks.find((mark) => mark.type.name === "charStyle")?.attrs.styleId as string | undefined) ?? null;
