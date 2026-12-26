/** What a deck shows otherwise than PowerPoint, said once when it opens. */
import { getLanguage, t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { backend } from "~/app/backend";
import type { Deck } from "~/app/deck";
import { getDeck } from "~/app/session";

/** Names that fit in a notice. A deck can ask for dozens. */
const MOST = 4;

export function tellLacks(deck: Deck): void {
  // All the slides are looked at, so the first ones are drawn before.
  requestIdleCallback(() => void backend.lacks(deck.id).then(({ fonts, objects }) => {
    if (getDeck(deck.key) !== deck) return;
    if (fonts.length) {
      const names = fonts.length > MOST ? [...fonts.slice(0, MOST - 1), t("stage.moreFonts", { count: fonts.length - MOST + 1 })] : fonts;
      notify({ document: deck.key, tag: "fonts", text: t("stage.fonts", { count: fonts.length, names: new Intl.ListFormat(getLanguage(), { type: "conjunction" }).format(names) }) });
    }
    if (objects) notify({ document: deck.key, tag: "undrawn", text: t("stage.undrawn", { count: objects }) });
  }, () => undefined), { timeout: 3000 });
}
