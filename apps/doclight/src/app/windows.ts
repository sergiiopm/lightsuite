/** Documents that go from a window to another, with everything they have. */
import "@/app/locales/files";
import { backend, describeError, type Point } from "@/app/backend";
import { pack, placeOf, unpack, type Parcel } from "@/app/carry";
import { newDocument, whenWritten } from "@/app/files";
import { prepareFonts } from "@/app/fonts";
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { activate, activeDocument, allDocuments, documents, getDocument, setAside, type OpenDocument } from "@/app/session";
import { restTooltips } from "@/ui/tooltip";

const leaving = new Map<OpenDocument, Promise<void>>();

/** Those that are on their way, with what they had here gone or back in its place. */
export const settled = async (): Promise<void> => void (await Promise.all(leaving.values()));

/** Where a document goes. */
interface Destination {
  /** Its label. A new one without it. */
  window?: string;
  /** Of the page of the new window, where the mouse that pulls a tab out has it. */
  held?: Point;
}

/** To another window, or to a new one. The last document of a window takes its window away. */
export function sendDocument(key: string | null, to: Destination = {}): Promise<void> {
  const target = getDocument(key);
  if (!target) return Promise.resolve();
  const going = leaving.get(target) ?? send(target, to).finally(() => leaving.delete(target));
  leaving.set(target, going);
  return going;
}

async function send(target: OpenDocument, to: Destination): Promise<void> {
  target.story?.close();
  await whenWritten(target);
  const isAlone = documents.get().list.length === 1;
  if (getDocument(target.key) !== target || (isAlone && !to.window)) return;
  const place = placeOf(target);
  // First the window, because a hand may be pulling. With a long document the rest of what is here takes a while.
  const opening = to.window ? undefined : backend.openWindow(to.held);
  // Alone it stays in sight until its window closes, but nothing can be written in it any more.
  const aside = isAlone ? null : setAside(target);
  target.element.inert = true;
  if (aside) activeDocument()?.editor.view.focus();
  let opened: string | undefined;
  try {
    opened = await opening;
    await backend.sendDocument(target.id, { ...pack(target, place), held: Boolean(to.held) } satisfies Parcel, to.window ?? opened!);
  } catch (error) {
    if (opened) void backend.giveUpWindow(opened).catch(() => undefined);
    target.element.inert = false;
    aside?.putBack();
    activeDocument()?.editor.view.focus();
    notify({ tone: "error", document: target.key, tag: "move", text: t("files.moveFailed", { name: target.view.title, reason: describeError(error) }) });
    return;
  }
  (aside ?? setAside(target)).forget();
  if (!documents.get().list.length) void backend.requestClose();
}

let receiving: Promise<unknown> = Promise.resolve();
/** Shows what other windows have sent. Says whether there was something. */
export function receive(): Promise<boolean> {
  const next = receiving.then(async () => {
    let came = false;
    for (let parcel = await backend.takeDocument(); parcel; parcel = await backend.takeDocument()) came = (await show(parcel as Parcel)) || came;
    return came;
  });
  receiving = next.catch(() => undefined);
  return next;
}

async function show(parcel: Parcel): Promise<boolean> {
  const { id, format } = parcel.file;
  try {
    if (format === "docx") await prepareFonts(parcel);
    const current = activeDocument();
    const target = unpack(parcel, current?.untouched ? current.key : undefined);
    if (parcel.held) restTooltips();
    if (await backend.documentArrived(id)) {
      // A copy of what was undone since would be offered after a crash.
      if (!target.view.dirty) void backend.discardSnapshot(id).catch(() => undefined);
      target.editor.view.focus();
      return true;
    }
    // It took so long that the other window has it again.
    setAside(target).forget();
    if (!documents.get().list.length) await newDocument();
  } catch (error) {
    console.error(error);
    await backend.documentRefused(id);
  }
  return false;
}

export function listenToWindows(): void {
  backend.onDocumentSent(() => void receive());
  backend.onShowDocument((id) => {
    const target = allDocuments().find((item) => item.id === id);
    if (target) activate(target.key);
  });
}
