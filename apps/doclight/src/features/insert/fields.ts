/** Fields the document can recompute on its own: numbers, references, pages, dates and the table of contents. */
import type { Editor } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import {
  batch, bookmarkText, findBookmark, findToc, getDocumentCounts, getParts, insertToc, listLabelAt, run, updateFields, type Command,
} from "@/editor/core";
import { getLayout } from "@/layout";
import { getFeatureHost } from "../host";
import { formatDate } from "./dates";

export interface FieldCode {
  name: string;
  argument: string;
  /** Switches in lower case, with their value: `\@ "d/M"` is `{ "@": "d/M" }`. */
  switches: Record<string, string>;
}
export function parseField(instr: string): FieldCode {
  const tokens = instr.match(/"(?:[^"\\]|\\.)*"|\\[^\s"]+|[^\s"]+/g) ?? [];
  const clean = (token: string) => (token.startsWith('"') ? token.slice(1, -1).replace(/\\(["\\])/g, "$1") : token);
  const code: FieldCode = { name: (tokens.shift() ?? "").toUpperCase(), argument: "", switches: {} };
  let last = "";
  for (const token of tokens) {
    if (/^\\\S/.test(token)) {
      last = token[1].toLowerCase();
      code.switches[last] = token.slice(2);
    } else if (last && !code.switches[last] && !FLAGS.has(last)) code.switches[last] = clean(token);
    else if (!code.argument) code.argument = clean(token);
  }
  return code;
}
/** Switches that never take a value in the fields used here. */
const FLAGS = new Set(["h", "p", "n", "w", "z", "u"]);

export const documentLanguage = (state: EditorState): string => getParts(state).settings.language || document.documentElement.lang || "es";

export type PageOf = (pos: number) => string | null;
export function pagesOf(editor: Editor): PageOf {
  const layout = getLayout(editor.view);
  return (pos) => (layout ? layout.pageInfo(layout.pageAt(pos))?.label ?? null : null);
}

const toRoman = (value: number) => {
  let text = "";
  for (const [size, digits] of [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]] as const) {
    for (; value >= size; value -= size) text += digits;
  }
  return text;
};
function numberAs(value: number, format: string): string {
  if (/^roman/i.test(format)) return format[0] === "r" ? toRoman(value).toLowerCase() : toRoman(value);
  if (/^alphabetic/i.test(format)) {
    const letter = String.fromCharCode(65 + ((value - 1) % 26)).repeat(Math.ceil(value / 26));
    return format[0] === "a" ? letter.toLowerCase() : letter;
  }
  return String(value);
}

function paragraphOf(doc: PmNode, pos: number): number {
  const $pos = doc.resolve(pos);
  let depth = $pos.depth;
  while (depth > 1 && $pos.node(depth).type.name !== "paragraph") depth -= 1;
  return $pos.before(depth);
}
/** Like Word, only the last dot goes: "1.1." gives "1.1" and "1)" stays. */
export const numberAt = (state: EditorState, pos: number): string | null =>
  listLabelAt(state, paragraphOf(state.doc, pos))?.trim().replace(/\.$/, "") || null;

export const relative = (at: number, target: number, language: string) =>
  language.toLowerCase().startsWith("es") ? (target < at ? "más atrás" : "más adelante") : target < at ? "above" : "below";

/** New text of a field, or null to leave it as it is. `sequences` counts the captions passed so far. */
export function fieldText(
  state: EditorState, field: { instr: string; pos: number }, pageOf: PageOf, sequences: Map<string, number>, now = new Date(),
): string | null {
  const { name, argument, switches } = parseField(field.instr);
  const language = documentLanguage(state);
  switch (name) {
    case "REF": case "PAGEREF": {
      const target = findBookmark(state.doc, argument);
      if (!target) return null;
      if (name === "PAGEREF") return pageOf(target.from);
      if ("p" in switches) return relative(field.pos, target.from, language);
      if ("r" in switches || "n" in switches || "w" in switches) return numberAt(state, target.from) ?? "0";
      return bookmarkText(state.doc, argument) || null;
    }
    case "SEQ": {
      const before = sequences.get(argument) ?? 0;
      const count = switches.r ? Number(switches.r) || 1 : "c" in switches ? before : before + 1;
      sequences.set(argument, count);
      return numberAs(count, switches["*"] ?? "");
    }
    case "DATE": case "TIME":
      return formatDate(now, switches["@"] || (name === "TIME" ? "H:mm" : language.startsWith("en") ? "M/d/yyyy" : "dd/MM/yyyy"), language);
    case "NUMWORDS": return String(getDocumentCounts(state).words);
    case "NUMCHARS": return String(getDocumentCounts(state).characters);
    default: return null;
  }
}

/** `w:fldLock` on the first run of a field, which the model keeps in its XML. */
const isLockedCode = (xml: unknown): boolean =>
  /\bfldLock\s*=\s*["'](?:1|true|on)["']/.test(/<\w+:(?:fldChar|fldSimple)\b[^>]*>/.exec(String(xml ?? ""))?.[0] ?? "");

/** The table of contents is locked by the run that starts it, or by its field when it is one line. */
export function isTocLocked(toc: { node: PmNode } | null): boolean {
  let code: unknown = null;
  toc?.node.descendants((node) => {
    if (code !== null) return false;
    if (node.type.name === "rawInline" && node.attrs.label === "fieldStart") code = node.attrs.xml;
    else if (node.type.name === "field" && node.attrs.kind === "toc") code = node.attrs.raw ?? "";
    return code === null;
  });
  return isLockedCode(code);
}

/** A command that does nothing when it does not apply, instead of stopping the batch. */
const optional = (command: Command): Command => (state, dispatch, view) => {
  command(state, dispatch, view);
  return true;
};
export const refresh = (pageOf: PageOf): Command => (state, dispatch, view) => {
  const sequences = new Map<string, number>();
  const toc = findToc(state.doc);
  const locked = isTocLocked(toc) ? toc : null;
  return updateFields((field) => {
    // A locked caption is not written, but it counts for the ones after it.
    const text = fieldText(state, field, pageOf, sequences);
    const isInside = locked && field.pos >= locked.pos && field.pos < locked.end;
    return isInside || isLockedCode(state.doc.nodeAt(field.pos)?.attrs.raw) ? null : text;
  })(state, dispatch, view);
};

/** For a new table, as Word does. */
export const NEW_TOC_LEVELS = 3;
/** Levels of a table that is already there: those of its range, or the deepest of the styles it names, or all nine. */
export function tocLevels(instr: string | null | undefined): number {
  const range = /\\o\s*"?\d+-(\d+)/.exec(instr ?? "");
  if (range) return Number(range[1]) || 9;
  const styles = /\\t\s*"([^"]*)"/.exec(instr ?? "")?.[1].split(/[,;]/) ?? [];
  return Math.min(9, Math.max(0, ...styles.map((part, index) => (index % 2 && Number(part)) || 0))) || 9;
}

export interface TocChoice { levels: number; title?: string }
export function tocCommand({ levels, title }: TocChoice, pageOf: PageOf): Command {
  return batch(insertToc({ levels, title, pageOf }), (state, dispatch) => {
    const toc = findToc(state.doc);
    const instr = String(toc?.node.attrs.instr ?? "");
    const range = `\\o "1-${levels}"`;
    const has = /\\o\b(?:\s*"?\d+-\d+"?)?/;
    // One that does not say its levels goes on like that, unless somebody chose others.
    const next = !toc || tocLevels(instr) === levels ? instr : has.test(instr) ? instr.replace(has, range) : `${instr.trimEnd()} ${range}`;
    if (toc && next !== instr) dispatch?.(state.tr.setNodeAttribute(toc.pos, "instr", next));
    return true;
  });
}

/** Writes the table of contents, and its pages again once it has pushed the text down. */
export async function writeToc(editor: Editor, choice: TocChoice): Promise<boolean> {
  if (!(await getFeatureHost().confirmPages(editor)) || !run(editor, tocCommand(choice, pagesOf(editor)))) return false;
  await settlePages(editor);
  return true;
}

function hasPageNumbers({ doc }: EditorState): boolean {
  let found = Boolean(findToc(doc));
  doc.descendants((node) => {
    found ||= node.type.name === "field" && parseField(String(node.attrs.instr ?? "")).name === "PAGEREF";
    return !found;
  });
  return found;
}

export async function updateAllFields(editor: Editor): Promise<void> {
  if (hasPageNumbers(editor.state) && !(await getFeatureHost().confirmPages(editor))) return;
  const pageOf = pagesOf(editor);
  const toc = findToc(editor.state.doc);
  run(editor, batch(
    optional(refresh(pageOf)),
    ...(toc && !isTocLocked(toc) ? [optional(insertToc({ levels: tocLevels(toc.node.attrs.instr), pageOf }))] : []),
  ));
  await settlePages(editor);
}

/** Part of the same undo step: undoing the change also undoes this. */
async function settlePages(editor: Editor) {
  const layout = getLayout(editor.view);
  if (!layout) return;
  await layout.whenComplete();
  if (editor.isDestroyed) return;
  const command = refresh(pagesOf(editor));
  run(editor, (state, dispatch, view) => command(state, dispatch && ((tr) => dispatch(tr.setMeta("addToHistory", false))), view));
}
