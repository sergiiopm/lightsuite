import type { Editor } from "@tiptap/core";
import { batch, getContext, insertImage, run, setObject, setPart, type Command, type ImageAttrs } from "@/editor/core";
import type { MediaInfo } from "@/model/document";
import { getFeatureHost } from "../host";

/** Asks for an image with the dialog of the system. */
export const pickImage = (): Promise<File | null> => new Promise((resolve) => {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
  input.addEventListener("cancel", () => resolve(null));
  input.click();
});

const withMedia = (media: MediaInfo): Command => (state, dispatch) => {
  dispatch?.(setPart(state, state.tr, ["media", media.id], media));
  return true;
};
/** Puts another picture in the selected image: same width, its own proportions. */
export async function replaceImage(editor: Editor, file: File): Promise<void> {
  const media = await getFeatureHost().addMedia(editor, file, file.name);
  const image = getContext(editor.state).object;
  if (image?.node.type.name !== "image") return void run(editor, insertImage({ media }));
  const { width, height } = image.node.attrs as ImageAttrs;
  const ratio = media.width && media.height ? media.height / media.width : height / width;
  run(editor, batch(withMedia(media), setObject({ mediaId: media.id, crop: null, width, height: Math.round(width * ratio) })));
}
