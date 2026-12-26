/** The images and other parts of a document, wherever they are: body, headers, footers, notes, comments and text boxes. */
import { mapParts, moveParts, partsOf } from "@/editor/core";
import type { DocumentParts, MediaInfo, NodeJson } from "@/model/document";

interface Content { body: NodeJson; parts: DocumentParts }

export function mapEverywhere({ body, parts }: Content, change: (node: NodeJson) => NodeJson): Content {
  const each = <T,>(store: Record<string, T>, map: (value: T) => T) => Object.fromEntries(Object.entries(store).map(([id, value]) => [id, map(value)]));
  const text = (doc: NodeJson) => mapParts(doc, change)!;
  return {
    body: text(body),
    parts: {
      ...parts, stories: each(parts.stories, (story) => ({ ...story, doc: text(story.doc) })), footnotes: each(parts.footnotes, text),
      endnotes: each(parts.endnotes, text), comments: each(parts.comments, (comment) => ({ ...comment, doc: text(comment.doc) })),
    } satisfies DocumentParts,
  };
}

/** Images shown anywhere in the document. */
export function mediaIds(content: Content): Set<string> {
  const ids = new Set<string>();
  mapEverywhere(content, (node) => {
    if (node.type === "image" && node.attrs?.mediaId) ids.add(String(node.attrs.mediaId));
    return node;
  });
  return ids;
}

/** What the document needs from its file: the images, and the parts of charts and other objects. */
export function partIds(content: Content): Set<string> {
  const ids = new Set<string>();
  mapEverywhere(content, (node) => {
    partsOf(node).forEach((id) => ids.add(id));
    return node;
  });
  return ids;
}

/** Gives the parts the ids they have in another package. */
export function withMedia(content: Content, moved: ReadonlyMap<string, MediaInfo>): Content {
  if (!moved.size) return content;
  const next = mapEverywhere(content, (node) => moveParts(node, (id) => moved.get(id)?.id));
  const media = Object.fromEntries(Object.entries(content.parts.media).filter(([id]) => !moved.has(id)));
  for (const info of moved.values()) if (info.mime.startsWith("image/")) media[info.id] = info;
  return { ...next, parts: { ...next.parts, media } };
}
