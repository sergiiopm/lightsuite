/** The images of a content, also those that the XML kept as it came names, and those of the boxes inside shapes. */
import type { NodeJson } from "@/model/document";

const isKept = ({ type }: NodeJson) => type === "rawInline" || type === "rawBlock";
const kept = ({ attrs }: NodeJson) => (attrs?.media ?? {}) as Record<string, string>;
const RELATION = /(\sr:\w+\s*=\s*)(?:"([^"]*)"|'([^']*)')/g;

/** Ids of the images of one node. */
export const mediaOf = (node: NodeJson): string[] =>
  isKept(node) ? Object.values(kept(node)) : node.type === "image" && node.attrs?.mediaId ? [String(node.attrs.mediaId)] : [];

/** Changes or removes each node that has images. What changes nothing stays the same object. */
export function mapMedia(node: NodeJson, change: (node: NodeJson) => NodeJson | null): NodeJson | null {
  if (node.type === "image" || isKept(node)) return change(node);
  const box = node.type === "shape" ? node.attrs?.textDoc as NodeJson | null | undefined : null;
  const nextBox = box && mapMedia(box, change);
  const content = node.content?.flatMap((child) => mapMedia(child, change) ?? []);
  const same = nextBox === box && (content?.length ?? 0) === (node.content?.length ?? 0) && (content ?? []).every((child, index) => child === node.content![index]);
  return same ? node : { ...node, ...(nextBox && { attrs: { ...node.attrs, textDoc: nextBox } }), ...(content && { content }) };
}

/** Gives the images of a node the ids they have in another document. The writer also finds them by that id in the kept XML. */
export function moveMedia(node: NodeJson, to: (id: string) => string | undefined): NodeJson {
  if (!mediaOf(node).some(to)) return node;
  if (!isKept(node)) return { ...node, attrs: { ...node.attrs, mediaId: to(mediaOf(node)[0]) } };
  const media: Record<string, string> = {};
  const xml = String(node.attrs!.xml).replace(RELATION, (all, name: string, a?: string, b?: string) => {
    const old = kept(node)[a ?? b ?? ""];
    if (!old) return all;
    const id = to(old);
    media[id ?? (a ?? b)!] = id ?? old;
    return id ? `${name}"${id}"` : all;
  });
  return { ...node, attrs: { ...node.attrs, xml, media } };
}

/** Whether the kept XML names something of its document that is not one of these images, as the data of a chart. */
export const isTied = (node: NodeJson, here: (id: string) => boolean): boolean => isKept(node) &&
  [...String(node.attrs?.xml ?? "").matchAll(RELATION)].some(([, , a, b]) => (a ?? b) && !here(kept(node)[a ?? b] ?? ""));
