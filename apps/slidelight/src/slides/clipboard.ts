/**
 * Whole slides on the clipboard. The engine keeps them with all they need, and on the clipboard of Windows goes
 * the key of that copy, with their titles for other programs.
 */
import { TextSelection } from "prosemirror-state";
import { holdKeys } from "@/app/hold";
import { t } from "@/app/i18n";
import { dismissTag, notify } from "@/app/messages";
import { backend } from "~/app/backend";
import type { Deck } from "~/app/deck";
import { activeDeck } from "~/app/session";
import { isWide } from "~/script/commands";
import { deckOf } from "~/script/html";
import { copied, copy, newKey } from "~/stage/clipboard";
import { several, take } from "./marks";

interface Copy { key: string; count: number; /** Slides of a script, from the first letter to the last. */ whole: boolean }
const KEY = /data-slides="([\w-]+) (\d+)( whole)?"/;
const readKey = (html: string): Copy | null => {
  const [, key, count, whole] = KEY.exec(html) ?? [];
  return key ? { key, count: Number(count), whole: Boolean(whole) } : null;
};
const attribute = ({ key, count, whole }: Copy) => `data-slides="${key} ${count}${whole ? " whole" : ""}"`;
const escaped = (text: string) => text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);
const tag = "slides";
/** The last thing that a menu left on the clipboard, in case that Windows gives back only its words. */
let left: { text: string; html: string } | null = null;

const titleOf = (deck: Deck, id: number) => deck.slides.get(id)?.title.map(({ text }) => text).join("").replace(/\v/g, " ") || t("app.untitled");
/** Asks the engine to keep them. `html` and `text` are for the clipboard. */
function keep(deck: Deck, ids: readonly number[]): { html: string; text: string; done: Promise<void> } {
  deck.commit();
  const key = newKey();
  const titles = ids.map((id) => titleOf(deck, id));
  return {
    text: titles.join("\n"), html: `<div ${attribute({ key, count: ids.length, whole: true })}>${titles.map((title) => `<p>${escaped(title)}</p>`).join("")}</div>`,
    done: carry(deck, key, ids),
  };
}
/** The copy that the engine has. What is on the clipboard may be from before the app was opened. */
let held = "";
function carry(deck: Deck, key: string, ids: readonly number[]): Promise<void> {
  held = key;
  const done = deck.query(() => backend.carry(deck.id, key, ids));
  copy(done);
  done.catch(() => {
    if (held === key) held = "";
    notify({ tone: "error", document: deck.key, tag: "copy", text: t("stage.copyFailed") });
  });
  return done;
}
/** Nothing goes away before its copy is safe. */
function removeAfter(deck: Deck, [slide, ...more]: readonly number[], done: Promise<unknown>): void {
  void deck.during(done.then(() => deck.edit({ type: "delete", slide, more }), () => undefined));
}
function canCut(deck: Deck, ids: readonly number[]): boolean {
  if (ids.length < deck.order.length) return true;
  notify({ document: deck.key, tag: "copy", text: t("slides.all") });
  return false;
}

/** The ones that are taken in the list. */
export function deleteSlides(deck: Deck): void {
  const [slide, ...more] = several(deck);
  if (more.length + 1 < deck.order.length) void deck.edit({ type: "delete", slide, more });
  else notify({ document: deck.key, tag: "copy", text: t("why.only") });
}

/** From a menu. */
export async function copySlides(deck: Deck, cut: boolean): Promise<void> {
  const ids = several(deck);
  if (cut && !canCut(deck, ids)) return;
  const { html, text, done } = keep(deck, ids);
  left = { text, html };
  const written = navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
  written.catch(() => notify({ tone: "error", document: deck.key, tag: "copy", text: t("stage.copyFailed") }));
  if (cut) removeAfter(deck, ids, Promise.all([done, written]));
}
/** From a menu. What is not slides is said, because this can only put slides. */
export async function pasteFromMenu(deck: Deck): Promise<void> {
  let html = "";
  try {
    for (const item of await navigator.clipboard.read()) {
      if (item.types.includes("text/html")) html = await (await item.getType("text/html")).text();
      if (!readKey(html) && left && item.types.includes("text/plain") && (await (await item.getType("text/plain")).text()).replace(/\r\n/g, "\n") === left.text) html = left.html;
    }
  } catch {
    return void notify({ document: deck.key, tag: "copy", text: t("slides.blocked") });
  }
  const found = readKey(html);
  if (found) paste(deck, found);
  else notify({ document: deck.key, tag: "copy", text: t("slides.none") });
}

function paste(deck: Deck, { key, count }: Copy): void {
  if (key !== held) return void notify({ document: deck.key, tag: "copy", text: t("slides.gone") });
  // What is written now goes in before they do.
  deck.commit();
  void deck.during(copied().then(async () => {
    const after = several(deck).at(-1)!;
    const ids = Array.from({ length: count }, () => deck.newSlideId());
    if (!(await deck.edit({ type: "pasteSlides", after, ids, clip: key }))) return;
    if (deck.arrived?.refused) return void notify({ document: deck.key, tag, lasting: true, text: t("slides.refused") });
    if (deck.script) deck.go(ids.at(-1)!);
    else take(deck, ids, ids.at(-1)!, ids[0]);
    last = { deck, after, ids, key };
    tell(deck, count);
  }));
}
let last: { deck: Deck; after: number; ids: number[]; key: string } | null = null;
export const canKeep = (deck: Deck): boolean => last?.deck === deck && (deck.arrived?.otherLook ?? false);
/** The slides that have just come look as where they come from. It is still the same change, undone at once. */
export async function keepLook(deck: Deck): Promise<void> {
  if (!canKeep(deck)) return;
  const { after, ids, key } = last!;
  if (!(await deck.edit({ type: "pasteSlides", after, ids, clip: key, keep: true, again: true }))) return;
  if (deck.script) deck.go(ids.at(-1)!);
  else take(deck, ids, ids.at(-1)!, ids[0]);
  tell(deck, ids.length);
}

const named = (names: readonly string[]) => [...names.slice(0, 3).map((name) => `"${name}"`), ...(names.length > 3 ? [t("slides.more", { count: names.length - 3 })] : [])].join(", ");
function tell(deck: Deck, count: number): void {
  const { otherLook = false, links = [], missing = [] } = deck.arrived ?? {};
  const lost = [links.length && t("slides.links", { names: named(links), count: links.length }), missing.length && t("slides.missing", { names: named(missing), count: missing.length })].filter(Boolean).join(" ");
  dismissTag(tag, deck.key);
  if (otherLook) notify({ document: deck.key, tag, lasting: true, text: `${t("slides.look", { count })} ${lost}`.trim(), actions: [{ label: t("slides.keep"), run: () => void keepLook(deck) }] });
  else if (lost) notify({ document: deck.key, tag, lasting: true, text: lost });
  loss = { deck, text: lost };
}
let loss: { deck: Deck; text: string } | null = null;
/** Something else was changed, and the look cannot be chosen any more. What was lost is still said. */
export function late(deck: Deck): void {
  if (loss?.deck !== deck) return;
  dismissTag(tag, deck.key);
  if (loss.text) notify({ document: deck.key, tag, lasting: true, text: loss.text });
  loss = null;
}

// ---------------------------------------------------------------- the keys

/** Writing in a field, or in a text of the slide. */
const isField = (event: ClipboardEvent) => event.composedPath().some((node) => node instanceof HTMLElement && (node.matches("input, textarea") || node.contentEditable === "plaintext-only"));
const inDialog = () => document.querySelector("dialog[open]") !== null;
const inList = () => document.activeElement?.closest(".thumbs, .read") != null;

/** The slides of the text that is selected in a script, when it is more than a piece of one. */
function selected(deck: Deck): { ids: number[]; whole: boolean } | null {
  const { state } = deck.script!.view;
  if (!isWide(state)) return null;
  const { doc, selection: { from, to } } = state;
  const ids: number[] = [];
  let whole = true;
  const hasThings = (a: number, b: number) => {
    let found = false;
    doc.nodesBetween(a, b, (node) => { found ||= node.isLeaf && !node.isText; return !found; });
    return found;
  };
  doc.forEach((node, pos) => {
    const [start, end] = [pos + 1, pos + node.nodeSize - 1];
    if (end <= from || start >= to) return;
    ids.push(node.attrs.id as number);
    const nothing = (a: number, b: number) => a >= b || (!doc.textBetween(a, b) && !hasThings(a, b));
    whole &&= nothing(start, Math.min(from, end)) && nothing(Math.max(to, start), end);
  });
  return ids.length > 1 || whole ? { ids, whole } : null;
}

function onCopy(event: ClipboardEvent, cut: boolean): void {
  const deck = activeDeck();
  if (!deck || !event.clipboardData || inDialog() || isField(event)) return;
  const take = (html: string, text: string) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    event.clipboardData!.setData("text/plain", text);
    event.clipboardData!.setData("text/html", html);
  };
  if (deck.script) {
    const { view } = deck.script;
    const found = view.dom.contains(document.activeElement) ? selected(deck) : null;
    if (!found) return;
    // The words of always, for a text of here or of other programs. With them go the slides, for another deck.
    const { state } = view;
    const { dom, text } = view.serializeForClipboard(state.selection.content());
    const key = newKey();
    take(dom.innerHTML.replace("data-slidelight=", `${attribute({ key, count: found.ids.length, whole: found.whole })} data-slidelight=`), text);
    const done = carry(deck, key, found.ids);
    if (!cut) return;
    const release = holdKeys();
    const { from, to } = state.selection;
    void deck.during(done.catch(() => undefined).then(() => {
      const now = view.state;
      if (!now.doc.eq(state.doc)) return;
      view.dispatch(now.tr.setSelection(TextSelection.create(now.doc, from, to)));
      view.dispatch(view.state.tr.deleteSelection().setMeta("uiEvent", "cut"));
    }).finally(() => release(true)));
    return;
  }
  if (!inList() || !(document.getSelection()?.isCollapsed ?? true)) return;
  const ids = several(deck);
  if (cut && !canCut(deck, ids)) return event.preventDefault();
  const { html, text, done } = keep(deck, ids);
  take(html, text);
  if (cut) removeAfter(deck, ids, done);
}
window.addEventListener("copy", (event) => onCopy(event, false), true);
window.addEventListener("cut", (event) => onCopy(event, true), true);
window.addEventListener("paste", (event) => {
  const deck = activeDeck();
  const html = event.clipboardData?.getData("text/html") ?? "";
  const found = readKey(html);
  if (!deck || !found || isField(event) || inDialog()) return;
  // Words that come from a script go in another as words, unless they are its slides from end to end.
  const from = deckOf(html);
  if (deck.script && from !== null && (from === deck.id || !found.whole || found.key !== held)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  paste(deck, found);
}, true);
