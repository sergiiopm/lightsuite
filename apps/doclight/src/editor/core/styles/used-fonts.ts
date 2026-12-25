/** The fonts that the text of a document asks for. Those that are only in styles nobody uses do not count. */
import type { Mark, Node as PmNode } from "@tiptap/pm/model";
import type { DocumentParts, NodeJson, RunProps, TableRegion } from "@/model/document";
import { charStyleOf, marksToRunProps } from "../props";
import { getResolver, type StyleResolver, type TableContext } from "./resolve";

export interface FontUse { name: string; bold: boolean; italic: boolean }

type AnyNode = NodeJson | PmNode;
interface Reading { resolver: StyleResolver; found: Map<string, FontUse> }

const typeOf = (node: AnyNode): string => (typeof node.type === "string" ? node.type : node.type.name);
const childrenOf = (node: AnyNode): readonly AnyNode[] =>
  Array.isArray(node.content) ? node.content : (node as PmNode).content?.content ?? [];
/** Marks as the editor has them, also from the JSON of a file. */
const marksOf = (node: AnyNode): readonly Mark[] =>
  (node.marks ?? []).map((mark) => (typeof mark.type === "string" ? { type: { name: mark.type }, attrs: mark.attrs ?? {} } : mark)) as unknown as readonly Mark[];

function add({ found }: Reading, { font, bold = false, italic = false }: RunProps): void {
  if (font) found.set(`${font.toLowerCase()}|${bold}|${italic}`, { name: font, bold, italic });
}

/** A paragraph that has not changed is the same object. */
const seen = new WeakMap<StyleResolver, WeakMap<object, FontUse[]>>();

/** `tables`: the formats that a cell can have around the paragraph. Outside a table, none. */
function readParagraph(reading: Reading, node: AnyNode, tables: readonly (TableContext | null)[]): void {
  const { resolver } = reading;
  const attrs = node.attrs ?? {};
  const addRun = (run: RunProps, style: string | null) => {
    for (const table of tables) add(reading, resolver.resolveRun(attrs, run, style, table));
  };
  addRun((attrs.markRun as RunProps | null) ?? {}, null);
  const list = resolver.numberingOf(attrs);
  if (list) addRun(resolver.level(list)?.run ?? {}, null);
  for (const child of childrenOf(node)) {
    const marks = marksOf(child);
    addRun(marksToRunProps(marks), charStyleOf(marks));
    read(reading, child, tables);
  }
}

function read(reading: Reading, node: AnyNode, tables: readonly (TableContext | null)[]): void {
  const type = typeOf(node);
  if (type === "paragraph") {
    let known = seen.get(reading.resolver);
    if (!known) seen.set(reading.resolver, (known = new WeakMap()));
    let uses = known.get(node);
    if (!uses) {
      const own: Reading = { resolver: reading.resolver, found: new Map() };
      readParagraph(own, node, tables);
      known.set(node, (uses = [...own.found.values()]));
    }
    for (const use of uses) add(reading, { font: use.name, bold: use.bold, italic: use.italic });
    return;
  }
  let inside = tables;
  if (type === "table") {
    const styleId = (node.attrs?.styleId as string | null) ?? null;
    const regions = Object.keys(reading.resolver.tableStyle(styleId).table.regions ?? {}) as TableRegion[];
    inside = [{ styleId, regions: [] }, ...regions.map((region) => ({ styleId, regions: [region] }))];
  }
  for (const child of childrenOf(node)) read(reading, child, inside);
}

/** Of the text, headers, footers and notes. `body` can be the one of a file or the one being edited. */
export function usedFonts(body: AnyNode, parts: DocumentParts): FontUse[] {
  const reading: Reading = { resolver: getResolver(parts), found: new Map() };
  read(reading, body, [null]);
  const stories = [...Object.values(parts.stories).map(({ doc }) => doc), ...Object.values(parts.footnotes), ...Object.values(parts.endnotes)];
  for (const story of stories) read(reading, story, [null]);
  return [...reading.found.values()];
}
