/**
 * The parts of the file that a content needs, wherever they are: the images, and all that the XML kept as it came
 * leads to, as the data of a chart. The writer looks at `links`, so the XML never changes.
 */
import type { NodeJson } from "@/model/document";

const linksOf = ({ attrs }: NodeJson) => (attrs?.links ?? {}) as Record<string, string>;
/** An address outside of the file, which works in any document. */
const isOutside = (link: string) => link.startsWith("external ");
const RELATION = /\sr:\w+\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const NOTE = /<w:(?:foot|end)noteReference\b/;

/** Ids of the parts of one node. */
export function partsOf(node: NodeJson): string[] {
  const parts = Object.values(linksOf(node)).filter((link) => !isOutside(link));
  return node.type === "image" && node.attrs?.mediaId ? [String(node.attrs.mediaId), ...parts] : parts;
}

/** Changes or removes each node that may have parts. What changes nothing stays the same object. */
export function mapParts(node: NodeJson, change: (node: NodeJson) => NodeJson | null): NodeJson | null {
  const box = node.type === "shape" ? node.attrs?.textDoc as NodeJson | null | undefined : null;
  const nextBox = box && mapParts(box, change);
  const content = node.content?.flatMap((child) => mapParts(child, change) ?? []);
  const same = nextBox === box && (content?.length ?? 0) === (node.content?.length ?? 0) && (content ?? []).every((child, index) => child === node.content![index]);
  const next = same ? node : { ...node, ...(nextBox && { attrs: { ...node.attrs, textDoc: nextBox } }), ...(content && { content }) };
  return ["image", "shape", "rawInline", "rawBlock"].includes(node.type) ? change(next) : next;
}

/** Gives the parts of a node the ids they have in another document. */
export function moveParts(node: NodeJson, to: (id: string) => string | undefined): NodeJson {
  const { links, mediaId } = node.attrs ?? {};
  if (!partsOf(node).some((id) => (to(id) ?? id) !== id)) return node;
  return {
    ...node, attrs: {
      ...node.attrs,
      ...(links ? { links: Object.fromEntries(Object.entries(linksOf(node)).map(([name, link]) => [name, to(link) ?? link])) } : {}),
      ...(mediaId ? { mediaId: to(String(mediaId)) ?? mediaId } : {}),
    },
  };
}

/** Whether the XML of a node would mean the same in another document, once `came` tells which parts are there. */
export function isWhole(node: NodeJson, came: (id: string) => boolean): boolean {
  const xml = String(node.attrs?.xml ?? node.attrs?.raw ?? "");
  const links = linksOf(node);
  return !NOTE.test(xml) && Object.values(links).every((link) => isOutside(link) || came(link))
    && [...xml.matchAll(RELATION)].every(([, a, b]) => !(a ?? b) || (a ?? b) in links);
}
