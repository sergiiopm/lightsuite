/**
 * Shapes on the clipboard. The engine keeps them, with their pictures and all they need, and on the clipboard of
 * Windows goes the key of that copy, with the text for other programs.
 */
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { backend } from "~/app/backend";
import type { Deck } from "~/app/deck";
import type { Picked } from "~/app/model";
import { activeDeck } from "~/app/session";
import { removePicture } from "~/looks/pictures";

const KEY = /data-slidelight-shapes="([\w-]+)"/;
/** Pasting waits for the copy, which may be of another deck. */
let copying: Promise<unknown> = Promise.resolve();
export const copied = (): Promise<unknown> => copying;
export function copy(work: Promise<unknown>): void {
  copying = work.catch(() => undefined);
}
export const newKey = (): string => crypto.randomUUID();

const escaped = (text: string) => text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);
const onCanvas = () => document.activeElement?.classList.contains("live") ?? false;

function canCopy({ taken, canvas, key }: Deck): boolean {
  if (!canvas || !taken.length) return false;
  if (taken.every(({ copies }) => copies)) return true;
  notify({ document: key, tag: "copy", text: t("stage.noCopy") });
  return false;
}

function onCopy(event: ClipboardEvent, cut: boolean): void {
  const deck = activeDeck();
  if (!deck || !event.clipboardData || document.querySelector("dialog[open]") || !onCanvas() || !canCopy(deck)) return;
  event.preventDefault();
  event.stopPropagation();
  const key = newKey();
  const text = deck.canvas!.textOf(deck.chosen);
  event.clipboardData.setData("text/plain", text);
  event.clipboardData.setData("text/html", `<div data-slidelight-shapes="${key}">${text.split("\n").map((line) => `<p>${escaped(line)}</p>`).join("")}</div>`);
  const { current: slide } = deck;
  const shapes: Picked[] = [...deck.chosen];
  const done = deck.query(() => backend.copy(deck.id, key, { slide, shapes }));
  copy(done);
  const failed = () => notify({ tone: "error", document: deck.key, tag: "copy", text: t("stage.copyFailed") });
  if (!cut) return void done.catch(failed);
  // Nothing goes away before its copy is safe.
  void deck.during(done.then(() => (removePicture(deck) ? undefined : deck.edit({ type: "remove", slide, shapes })), failed));
}

/** Shapes that were copied here. False when it is something else. */
export function pasteShapes(deck: Deck, html: string): boolean {
  const key = KEY.exec(html)?.[1];
  if (!key) return false;
  const { current: slide } = deck;
  void deck.during(copied().then(() => deck.edit({ type: "paste", slide, clip: key }))).then(() => {
    if (activeDeck() === deck) deck.canvas?.focus();
  });
  return true;
}

export function installClipboard(): void {
  window.addEventListener("copy", (event) => onCopy(event, false), true);
  window.addEventListener("cut", (event) => onCopy(event, true), true);
  window.addEventListener("paste", (event) => {
    const deck = activeDeck();
    const data = event.clipboardData;
    // In a field, and in a text of the slide, only the words are of use.
    const writing = event.composedPath().some((node) => node instanceof HTMLElement && (node.matches("input, textarea") || node.contentEditable === "plaintext-only"));
    if (!deck || !data || writing || document.querySelector("dialog[open]")) return;
    const taken = pasteShapes(deck, data.getData("text/html"));
    const text = data.getData("text/plain");
    if (!taken && !(onCanvas() && text.trim() && deck.canvas)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!taken) void deck.canvas!.insert("text", undefined, text.replace(/\r\n?/g, "\n").trimEnd());
  }, true);
}
