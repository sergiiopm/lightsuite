/** What a document has that its pages do not show: it is kept as the file has it, and a grey box or a gap goes in its place. */
import type { DocumentParts } from "@/model/document";
import { shapeSource, type Drawing, type DrawingSource } from "@/editor/core";
import { marksOf } from "@/layout";

export type Undrawn = "chart" | "smartArt" | "ole" | "group" | "wordArt" | "textBox" | "drawing" | "shape" | "oldImage" | "pageBorder";
/** As they are named. */
const ORDER: readonly Undrawn[] = ["chart", "smartArt", "ole", "group", "wordArt", "textBox", "drawing", "shape", "oldImage", "pageBorder"];
/** Labels that the engine gives to what it keeps as XML. */
const KINDS: Record<string, Undrawn> = {
  chart: "chart", smartArt: "smartArt", ole: "ole", group: "group", canvas: "group", textBox: "textBox", drawing: "drawing", image: "oldImage",
};
/** Pictures that no browser reads. */
const OLD_IMAGE = /^image\/(?:x-)?(?:wmf|emf|tiff?)$/;

interface AnyNode { type: string; attrs?: Record<string, unknown> | null; content?: AnyNode[] }

/** `drawingOf` gives the drawing of an object that is already on the page. Only what it lacks is named. */
export function undrawnIn(body: AnyNode, parts: DocumentParts, drawingOf?: (source: DrawingSource) => Drawing | null | undefined): Map<Undrawn, number> {
  const found = new Map<Undrawn, number>();
  const add = (kind: Undrawn) => found.set(kind, (found.get(kind) ?? 0) + 1);
  const walk = (node: AnyNode): void => {
    const attrs = node.attrs ?? {};
    if (node.type === "rawInline") {
      const xml = String(attrs.xml ?? "");
      const kind = KINDS[String(attrs.label)];
      const drawing = kind && drawingOf?.({ xml, label: String(attrs.label), links: attrs.links });
      if (kind && !(drawing && !drawing.lacks.length)) add(kind === "textBox" && /<v:textpath\b/.test(xml) ? "wordArt" : kind);
    } else if (node.type === "image" && OLD_IMAGE.test(parts.media[String(attrs.mediaId)]?.mime ?? "")) add("oldImage");
    else if (node.type === "shape") {
      const source = shapeSource(attrs as unknown as Parameters<typeof shapeSource>[0]);
      const drawing = source && drawingOf?.(source);
      if (source && !(drawing && !drawing.lacks.length)) add("shape");
    }
    if (attrs.textDoc) walk(attrs.textDoc as AnyNode);
    node.content?.forEach((child) => walk(child));
  };
  walk(body);
  const sections = Object.values(parts.sections);
  const shown = new Set(sections.flatMap(({ headers, footers }) => [...Object.values(headers), ...Object.values(footers)]));
  for (const id of shown) if (parts.stories[id]) walk(parts.stories[id].doc as AnyNode);
  for (const note of [...Object.values(parts.footnotes), ...Object.values(parts.endnotes)]) walk(note as AnyNode);
  if (sections.some((section) => marksOf(section).pictures)) add("pageBorder");
  return new Map(ORDER.filter((kind) => found.has(kind)).map((kind) => [kind, found.get(kind)!]));
}
