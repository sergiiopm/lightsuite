/** Documents that go from a window to another, with everything they have. */
import "@/app/locales/files";
import { backend, describeError, type Held } from "@/app/backend";
import { pack, placeOf, unpack, type Parcel } from "@/app/carry";
import { newDocument, whenWritten } from "@/app/files";
import { prepareFonts } from "@/app/fonts";
import { guest, takeSpot } from "@/app/guest";
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { activate, activeDocument, allDocuments, documents, getDocument, setAside, type OpenDocument } from "@/app/session";
import { restTooltips } from "@/ui/tooltip";

const leaving = new Map<OpenDocument, Promise<boolean>>();

/** Those that are on their way, with what they had here gone or back in its place. */
export const settled = async (): Promise<void> => void (await Promise.all(leaving.values()));

/** Where a document goes. */
interface Destination {
  /** Its label. A new one without it. */
  window?: string;
  /** Of the page of the new window, where the mouse that pulls a tab out has it. */
  held?: Held;
  /** Let go over the bar of that window, in the place where its tab is waiting. */
  joins?: boolean;
}

/** To another window, or to a new one. The last document of a window takes its window away. Says whether it is there. */
export function sendDocument(key: string | null, to: Destination = {}): Promise<boolean> {
  const target = getDocument(key);
  if (!target) return Promise.resolve(false);
  const going = leaving.get(target) ?? send(target, to).finally(() => leaving.delete(target));
  leaving.set(target, going);
  return going;
}

async function send(target: OpenDocument, to: Destination): Promise<boolean> {
  target.story?.close();
  await whenWritten(target);
  const isAlone = documents.get().list.length === 1;
  if (getDocument(target.key) !== target || (isAlone && !to.window)) return false;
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
    await backend.sendDocument(target.id, { ...pack(target, place), held: Boolean(to.held), joins: to.joins } satisfies Parcel, to.window ?? opened!);
  } catch (error) {
    if (opened) void backend.giveUpWindow(opened).catch(() => undefined);
    target.element.inert = false;
    aside?.putBack();
    activeDocument()?.editor.view.focus();
    notify({ tone: "error", document: target.key, tag: "move", text: t("files.moveFailed", { name: target.view.title, reason: describeError(error) }) });
    return false;
  }
  (aside ?? setAside(target)).forget();
  if (!documents.get().list.length) void backend.requestClose();
  return true;
}

/** If the mouse let go of this window over the bar of another one, its document goes there, also when it is still coming here. */
export async function join(): Promise<void> {
  const to = await backend.takeJoin();
  if (!to) return;
  await receiving;
  const isThere = await sendDocument(documents.get().active, { window: to, joins: true }).catch(() => false);
  // Nobody sees this window until it is known that it stays.
  if (!isThere || documents.get().list.length) await backend.joinEnded();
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
    // Where it was seen that it would go. Otherwise, in the place of a document that nobody has used.
    const target = unpack(parcel, parcel.joins ? { index: takeSpot() } : { replace: current?.untouched ? current.key : undefined });
    if (parcel.held || parcel.joins) restTooltips();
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
  backend.onGuest(guest.set);
  backend.onJoin(() => void join());
  backend.onShowDocument((id) => {
    const target = allDocuments().find((item) => item.id === id);
    if (target) activate(target.key);
  });
}
