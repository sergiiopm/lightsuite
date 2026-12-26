/** What a deck shows otherwise than PowerPoint, said once when it opens. */
import { getLanguage, t, type MessageKey } from "@/app/i18n";
import { notify } from "@/app/messages";
import type { Deck } from "~/app/deck";
import { getDeck } from "~/app/session";
import { lacksOf, MISSING, simplerSaid } from "~/print/lacks";

/** Names that fit in a notice. A deck can ask for dozens. */
const MOST = 4;

const listed = (names: readonly string[]): string => new Intl.ListFormat(getLanguage(), { type: "conjunction" }).format(names);

export function tellLacks(deck: Deck): void {
  const damaged = deck.order.flatMap((id, index) => (deck.slides.get(id)?.damaged ? [String(index + 1)] : []));
  if (damaged.length) {
    const list = damaged.length > 2 * MOST ? [...damaged.slice(0, 2 * MOST - 1), t("stage.moreSlides", { count: damaged.length - 2 * MOST + 1 })] : damaged;
    notify({ document: deck.key, tag: "damaged", lasting: true, text: t("stage.damagedSlides", { count: damaged.length, list: listed(list) }) });
  }
  // All the slides are looked at, so the first ones are drawn before.
  requestIdleCallback(() => void lacksOf(deck).then(({ fonts, objects, simpler }) => {
    if (getDeck(deck.key) !== deck) return;
    if (fonts.length) {
      const names = fonts.length > MOST ? [...fonts.slice(0, MOST - 1), t("stage.moreFonts", { count: fonts.length - MOST + 1 })] : fonts;
      notify({ document: deck.key, tag: "fonts", text: t("stage.fonts", { count: fonts.length, names: listed(names) }) });
    }
    // One that cannot be drawn at all says so in its place.
    const count = objects.reduce((sum, [, kinds]) => sum + kinds.filter((kind) => kind !== "slide" && !MISSING.includes(kind)).length, 0);
    const missing = MISSING.filter((kind) => objects.some(([, kinds]) => kinds.includes(kind)));
    if (missing.length) notify({ document: deck.key, tag: "missing", text: t("stage.missing", { names: listed(missing.map((kind) => t(`stage.missing_${kind}` as MessageKey))) }) });
    const text = [count ? t("stage.undrawn", { count }) : "", simplerSaid(simpler)].filter(Boolean).join(" ");
    if (text) notify({ document: deck.key, tag: "undrawn", text });
  }, () => undefined), { timeout: 3000 });
}
