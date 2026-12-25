/** What leaves the editor for a file, a recovery copy or a merged letter. There is no other way out. */
import type { Editor } from "@tiptap/core";
import type { DocxContent } from "@/app/backend";
import { mapEverywhere } from "@/app/media";
import { SOURCE_MEDIA, partsForSaving } from "@/editor/core";
import type { NodeJson } from "@/model/document";

/** The document without the comments and notes that were deleted from the text. Word QA saves with it too. */
export const contentOf = ({ state }: Editor): DocxContent => ({ body: state.doc.toJSON() as NodeJson, parts: partsForSaving(state) });

/** An image that could not be read, as in a Markdown file that names one of the web, stays as its text. */
export const withoutSources = (content: DocxContent): DocxContent => mapEverywhere(content, (image) => {
  const id = String(image.attrs?.mediaId ?? "");
  if (!id.startsWith(SOURCE_MEDIA)) return image;
  const address = id.slice(SOURCE_MEDIA.length);
  const link = /^https?:/i.test(address) ? [{ type: "link", attrs: { href: address } }] : [];
  return { type: "text", text: String(image.attrs?.alt || address), marks: [...(image.marks ?? []), ...link] };
});
