/** What a deck shows otherwise than PowerPoint, said once when it opens. */
import { getLanguage, t } from "@/app/i18n";
import { notify } from "@/app/messages";
import type { Deck } from "~/app/deck";
import { getDeck } from "~/app/session";
import { lacksOf } from "~/print/lacks";

/** Names that fit in a notice. A deck can ask for dozens. */
const MOST = 4;

export function tellLacks(deck: Deck): void {
  // All the slides are looked at, so the first ones are drawn before.
  requestIdleCallback(() => void lacksOf(deck).then(({ fonts, objects }) => {
    if (getDeck(deck.key) !== deck) return;
    if (fonts.length) {
      const names = fonts.length > MOST ? [...fonts.slice(0, MOST - 1), t("stage.moreFonts", { count: fonts.length - MOST + 1 })] : fonts;
      notify({ document: deck.key, tag: "fonts", text: t("stage.fonts", { count: fonts.length, names: new Intl.ListFormat(getLanguage(), { type: "conjunction" }).format(names) }) });
    }
    // One that cannot be drawn at all says so in its place.
    const count = objects.reduce((sum, [, kinds]) => sum + kinds.filter((kind) => kind !== "slide").length, 0);
    if (count) notify({ document: deck.key, tag: "undrawn", text: t("stage.undrawn", { count }) });
  }, () => undefined), { timeout: 3000 });
}
