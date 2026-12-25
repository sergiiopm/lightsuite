/** Draft of the style sheet while it is edited, and how it becomes one undo step. */
import { BUILT_IN_STYLES, applyStyle, getParts, setPart, type Command, type RunPatch } from "@/editor/core";
import type { ParagraphPatch } from "@/editor/core/commands/util";
import type { Style, StyleSheet } from "@/model/document";

export type Draft = Record<string, Style | null>;

export const withDraft = (sheet: StyleSheet, draft: Draft): StyleSheet => ({
  ...sheet,
  styles: Object.fromEntries(Object.entries({ ...sheet.styles, ...draft }).filter((entry): entry is [string, Style] => entry[1] !== null)),
});

const clean = <T extends object>(props: T | undefined, patch: object): T =>
  Object.fromEntries(Object.entries({ ...props, ...patch }).filter(([, value]) => value !== null && value !== undefined)) as T;
export const editRun = (style: Style, patch: RunPatch): Style => ({ ...style, run: clean(style.run, patch) });
export const editParagraph = (style: Style, patch: ParagraphPatch): Style => ({ ...style, paragraph: clean(style.paragraph, patch) });

/** Whether `id` is `other` or comes from it, so that a style is never based on itself. */
export function comesFrom(sheet: StyleSheet, id: string, other: string): boolean {
  for (let at: string | undefined = id, left = 32; at && left; at = sheet.styles[at]?.basedOn, left -= 1) if (at === other) return true;
  return false;
}
export function freeId(sheet: StyleSheet, name: string): string {
  const base = name.normalize("NFD").replace(/[^A-Za-z0-9]/g, "") || "Style";
  let id = base;
  for (let count = 1; sheet.styles[id]; count += 1) id = `${base}${count}`;
  return id;
}
export function freeName(sheet: StyleSheet, name: string): string {
  const taken = new Set(Object.values(sheet.styles).map((style) => style.name.toLowerCase()));
  let next = name;
  for (let count = 2; taken.has(next.toLowerCase()); count += 1) next = `${name} ${count}`;
  return next;
}
export const isBuiltIn = (style: Style): boolean =>
  /^(heading|toc|index) \d$/i.test(style.name) || Object.values(BUILT_IN_STYLES).some((other) => other.name.toLowerCase() === style.name.toLowerCase());

/** New styles take their id from the name they end up with, which is what other programs show for unknown ones. */
export function settleIds(sheet: StyleSheet, draft: Draft): { draft: Draft; idOf(id: string): string } {
  const ids = new Map<string, string>();
  let known: StyleSheet = sheet;
  for (const style of Object.values(draft)) {
    if (!style || sheet.styles[style.id]) continue;
    const id = freeId(known, style.name);
    ids.set(style.id, id);
    known = { ...known, styles: { ...known.styles, [id]: style } };
  }
  const idOf = (id: string) => ids.get(id) ?? id;
  return {
    idOf,
    draft: Object.fromEntries(Object.entries(draft).map(([id, style]) => [idOf(id), style && {
      ...style, id: idOf(id), name: style.name.trim(), ...(style.basedOn && { basedOn: idOf(style.basedOn) }), ...(style.next && { next: idOf(style.next) }),
    }])),
  };
}

/** Writes the changed styles. What used a deleted style goes to the one it was based on. */
export function saveStyles(draft: Draft, use?: string): Command {
  return (state, dispatch, view) => {
    const { tr } = state;
    const { styles, defaultParagraphStyle } = getParts(state).styles;
    const heir = (id: string): string | null => {
      let at: string | undefined = styles[id]?.basedOn;
      while (at && draft[at] === null) at = styles[at]?.basedOn;
      return at && at !== defaultParagraphStyle ? at : null;
    };
    const gone = Object.keys(draft).filter((id) => draft[id] === null && styles[id]);
    for (const [id, style] of Object.entries(draft)) {
      if (style) setPart(state, tr, ["styles", "styles", id], { ...style, dirty: true });
      else if (styles[id]) setPart(state, tr, ["styles", "styles", id], undefined);
    }
    for (const style of Object.values(styles)) {
      const next = draft[style.id] ?? style;
      const patch = { ...(next.basedOn && gone.includes(next.basedOn) && { basedOn: heir(next.basedOn) ?? defaultParagraphStyle }), ...(next.next && gone.includes(next.next) && { next: defaultParagraphStyle }) };
      if (!gone.includes(style.id) && Object.keys(patch).length) setPart(state, tr, ["styles", "styles", style.id], { ...next, ...patch, dirty: true });
    }
    if (gone.length) {
      const { charStyle } = state.schema.marks;
      state.doc.descendants((node, pos) => {
        if (gone.includes(node.attrs.styleId as string)) tr.setNodeAttribute(pos, "styleId", heir(node.attrs.styleId as string));
        const mark = charStyle.isInSet(node.marks);
        if (mark && node.isInline && gone.includes(mark.attrs.styleId as string)) tr.removeMark(pos, pos + node.nodeSize, mark);
      });
    }
    if (!tr.steps.length && !use) return false;
    if (dispatch && use) {
      applyStyle(use)(state.apply(tr), (applied) => {
        for (const step of applied.steps) tr.step(step);
        if (applied.storedMarksSet) tr.setStoredMarks(applied.storedMarks);
      }, view);
    }
    dispatch?.(tr);
    return true;
  };
}
