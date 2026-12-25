/** The images of a document, wherever they are: body, headers, footers, notes, comments and text boxes. */
import type { DocumentParts, MediaInfo, NodeJson } from "@/model/document";

interface Content { body: NodeJson; parts: DocumentParts }

/** Changes the images of a text and of the boxes inside it. What has none stays the same object. */
function mapImages(node: NodeJson, change: (image: NodeJson) => NodeJson): NodeJson {
  if (node.type === "image") return change(node);
  const box = node.type === "shape" ? node.attrs?.textDoc as NodeJson | null | undefined : null;
  const nextBox = box && mapImages(box, change);
  const content = node.content?.map((child) => mapImages(child, change));
  const same = nextBox === box && (content ?? []).every((child, index) => child === node.content![index]);
  return same ? node : { ...node, ...(nextBox && { attrs: { ...node.attrs, textDoc: nextBox } }), ...(content && { content }) };
}

export function mapEverywhere({ body, parts }: Content, change: (image: NodeJson) => NodeJson): Content {
  const each = <T,>(store: Record<string, T>, map: (value: T) => T) => Object.fromEntries(Object.entries(store).map(([id, value]) => [id, map(value)]));
  const text = (doc: NodeJson) => mapImages(doc, change);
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
    if (image.attrs?.mediaId) ids.add(String(image.attrs.mediaId));
    return image;
  });
  return ids;
}

/** Gives the images the ids they have in another package. */
export function withMedia(content: Content, moved: ReadonlyMap<string, MediaInfo>): Content {
  if (!moved.size) return content;
  const next = mapEverywhere(content, (image) => {
    const media = moved.get(String(image.attrs?.mediaId));
    return media ? { ...image, attrs: { ...image.attrs, mediaId: media.id } } : image;
  });
  const media = Object.fromEntries(Object.entries(content.parts.media).filter(([id]) => !moved.has(id)));
  for (const info of moved.values()) media[info.id] = info;
  return { ...next, parts: { ...next.parts, media } };
}
