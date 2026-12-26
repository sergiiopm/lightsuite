/** Pictures that come in: from a dialog, the clipboard or a drop, onto the slide and into the script. */
import "./locales";
import { deleteSelection } from "prosemirror-commands";
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { backend } from "~/app/backend";
import type { Deck } from "~/app/deck";
import type { Picked } from "~/app/model";
import { activeDeck } from "~/app/session";
import { newLineId } from "~/script/schema";
import { isPicture, readPicture } from "./images";
import { pictureOf } from "./open";

/** Without the extension, which says nothing to who listens to the slide. */
const nameOf = (file: File) => file.name.replace(/\.[a-z0-9]{2,5}$/i, "") || t("pictures.name");

async function stash(deck: Deck, file: File): Promise<number | null> {
  try {
    const { bytes, drawing } = await readPicture(file);
    return await backend.stash(deck.id, bytes, drawing);
  } catch {
    notify({ tone: "error", document: deck.key, tag: "pictures", text: t("pictures.unread", { name: file.name }) });
    return null;
  }
}

export interface Place { slide: number; /** Line above it. Zero is before all of them, and nothing is the end. */ after?: number }
/** One after another, in the order given, each one below the one before. */
export async function insertPictures(deck: Deck, files: readonly File[], place?: Place): Promise<void> {
  const at = place ?? { slide: deck.current, after: deck.script?.line };
  let { after } = at;
  let last: number | null = null;
  for (const file of files) {
    const media = await stash(deck, file);
    if (media === null) continue;
    const line = newLineId();
    if (!await deck.edit({ type: "picture", slide: at.slide, line, after, media, name: nameOf(file), alt: "" })) return;
    after = last = line;
  }
  if (last === null || activeDeck() !== deck) return;
  if (deck.script) {
    deck.script.selectPicture(last);
    deck.script.view.focus();
  } else {
    if (deck.current !== at.slide) deck.go(at.slide);
    const made = deck.slide?.pictures.at(-1);
    if (made) deck.pick(made);
  }
}
/** `old`: the one that was taken when it was asked for, and not after the dialog. */
export async function replacePicture(deck: Deck, file: File, slide: number, old: Picked): Promise<void> {
  const media = await stash(deck, file);
  // What the old one said is not true of the new one.
  if (media !== null) await deck.edit({ type: "replace", slide, id: old.id, nth: old.nth, media, name: nameOf(file), alt: "" });
}

/** Out of the script, when that is where it is. */
export function removePicture(deck: Deck): boolean {
  const line = pictureOf(deck)?.line ?? null;
  if (!deck.script || line === null) return false;
  deck.script.selectPicture(line);
  deck.script.run(deleteSelection);
  return true;
}

/** The page reads the files itself, so there is no path and nothing to allow. */
export function choosePictures(multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    input.accept = ".png,.jpg,.jpeg,.jfif,.gif,.svg,.webp,.avif,.bmp";
    input.className = "ui-hidden pictures-input";
    input.tabIndex = -1;
    document.querySelectorAll(".pictures-input").forEach((old) => old.remove());
    document.body.append(input);
    const done = () => {
      input.remove();
      resolve([...input.files ?? []]);
    };
    input.addEventListener("change", done);
    input.addEventListener("cancel", done);
    input.click();
  });
}

/** Where something let go over the window falls. */
function placeAt(deck: Deck, { target, clientX: left, clientY: top }: DragEvent): Place {
  if (deck.script && (target as Element).closest?.(".script")) {
    const { view } = deck.script;
    const found = view.posAtCoords({ left, top });
    const $pos = found && view.state.doc.resolve(found.inside >= 0 ? found.inside + 1 : found.pos);
    if ($pos && $pos.depth > 0) {
      const slide = $pos.node(1);
      const above = slide.children.slice(1, $pos.index(1) + 1).reverse().find((child) => child.type.name === "picture" || (child.type.name === "line" && child.content.size));
      return { slide: slide.attrs.id as number, after: (above?.attrs.id as number | undefined) ?? 0 };
    }
  }
  const thumb = (target as Element).closest?.(".thumbs li");
  if (thumb) return { slide: deck.order[[...thumb.parentElement!.children].indexOf(thumb)] };
  return { slide: deck.current };
}

/** The pictures of a drop go to the open deck. Answers the files that are something else. */
export function takeDropped(event: DragEvent): File[] {
  const files = [...event.dataTransfer?.files ?? []];
  const deck = activeDeck();
  const pictures = files.filter(isPicture);
  if (deck && pictures.length) void insertPictures(deck, pictures, placeAt(deck, event));
  return files.filter((file) => !isPicture(file));
}
export function installPictures(): void {
  window.addEventListener("paste", (event) => {
    const { target, clipboardData } = event;
    const deck = activeDeck();
    const pictures = [...clipboardData?.files ?? []].filter(isPicture);
    // Office leaves a picture of any text that is copied. The text is what was meant.
    if (!deck || !pictures.length || clipboardData!.getData("text/plain").trim() || document.querySelector("dialog[open]")) return;
    if ((target as Element).closest?.("input, textarea")) return;
    event.preventDefault();
    event.stopPropagation();
    // From the web comes a file without a name of its own.
    const named = pictures.map((file) => (/^image\.\w+$/.test(file.name) ? new File([file], t("pictures.name"), { type: file.type }) : file));
    void insertPictures(deck, named);
  }, true);
}
