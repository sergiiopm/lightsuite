/** Links of the script: what counts as an address, and where each one goes. */
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { createStore } from "@/app/store";
import { backend, describeError } from "~/app/backend";
import type { Deck } from "~/app/deck";
import { plain } from "~/app/model";
import "./locales";

export const UNSAFE = /^\s*(javascript|data|vbscript):/i;
/** Address of what was typed, or null when it looks like the name of a slide. After Doclight's LinkPanel. */
export function toHref(input: string): string | null {
  const text = input.trim();
  if (!text || UNSAFE.test(text)) return null;
  if (/^(mailto|tel|https?|ftp|file):/i.test(text) || /^[a-z][a-z\d+.-]+:\/\//i.test(text)) return text;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(text)) return `mailto:${text}`;
  if (/^(www\.|localhost(:|\/|$))/i.test(text) || /^[\p{L}\d-]+(\.[\p{L}\d-]+)*\.\p{L}{2,}([/:?#]\S*)?$/u.test(text)) return `https://${text}`;
  return null;
}

/** The slide of a link inside the deck. */
export const jumpOf = (href: string): number | null => (/^#\d+$/.test(href) ? Number(href.slice(1)) : null);
export const slideName = (deck: Deck, id: number): string => {
  const title = plain(deck.slides.get(id)?.title ?? []).replace(/\v/g, " ").trim();
  const name = t("app.slideName", { at: deck.order.indexOf(id) + 1 });
  return title ? `${name}, ${title}` : name;
};
/** What a link says of itself when the pointer is over it. */
export function nameOf(deck: Deck, href: string): string {
  const slide = jumpOf(href);
  return slide === null ? href.replace(/^mailto:/i, "") : deck.slides.has(slide) ? slideName(deck, slide) : t("links.gone");
}
export function openAddress(href: string, document?: string): void {
  void backend.openLink(href).catch((error: unknown) => notify({ tone: "error", document, tag: "link", text: t("links.failed", { reason: describeError(error) }) }));
}
export function follow(deck: Deck, href: string): void {
  const slide = jumpOf(href);
  if (slide === null) openAddress(href, deck.key);
  else if (deck.slides.has(slide)) {
    deck.go(slide);
    deck.focus();
  }
}

/** The deck whose link is being written. */
export const linking = createStore<Deck | null>(null);
