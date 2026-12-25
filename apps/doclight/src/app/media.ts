/** The images of a document, wherever they are: body, headers, footers, notes, comments and text boxes. */
import { mapMedia, mediaOf, moveMedia } from "@/editor/core";
import type { DocumentParts, MediaInfo, NodeJson } from "@/model/document";

interface Content { body: NodeJson; parts: DocumentParts }

export function mapEverywhere({ body, parts }: Content, change: (image: NodeJson) => NodeJson): Content {
  const each = <T,>(store: Record<string, T>, map: (value: T) => T) => Object.fromEntries(Object.entries(store).map(([id, value]) => [id, map(value)]));
  const text = (doc: NodeJson) => mapMedia(doc, change)!;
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
  mapEverywhere(content, (image) => {
    mediaOf(image).forEach((id) => ids.add(id));
    return image;
  });
  return ids;
}

/** Gives the images the ids they have in another package. */
export function withMedia(content: Content, moved: ReadonlyMap<string, MediaInfo>): Content {
  if (!moved.size) return content;
  const next = mapEverywhere(content, (image) => moveMedia(image, (id) => moved.get(id)?.id));
  const media = Object.fromEntries(Object.entries(content.parts.media).filter(([id]) => !moved.has(id)));
  for (const info of moved.values()) media[info.id] = info;
  return { ...next, parts: { ...next.parts, media } };
}
